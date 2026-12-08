import io
import uuid
from pathlib import Path

import pytest
from botocore.response import StreamingBody
from botocore.stub import Stubber
from PIL import Image

from app.core.config import Settings, get_settings
from app.core.storage import S3Storage, get_storage
from tests import helpers as h


def picture(fmt: str = "JPEG", size: tuple[int, int] = (800, 600), **save) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", size, (40, 120, 80)).save(out, fmt, **save)
    return out.getvalue()


async def upload(client, u, listing_id: str, data: bytes, name: str = "photo.jpg"):
    return await client.post(f"/listings/{listing_id}/images", headers=u["headers"], files={"file": (name, data, "image/jpeg")})


def stored_files() -> list[Path]:
    root = Path(get_settings().storage_dir) / "public"
    return [p for p in root.rglob("*") if p.is_file()]


@pytest.fixture(autouse=True)
def empty_storage():
    for p in stored_files():
        p.unlink()
    yield


@pytest.fixture
async def world(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    owner, other = await h.register(client, totp_clock), await h.register(client, totp_clock)
    for u in (owner, other):
        await h.verify_user(client, totp_clock, admin, u)
    listing = await h.make_listing(client, owner, await h.first_institution_id())
    return owner, other, listing["id"]


def media_path(url: str) -> str:
    return url.removeprefix("/api/v1")


async def test_upload_reencodes_and_serves_cacheable_webp(client, world):
    owner, _, lid = world
    r = await upload(client, owner, lid, picture(size=(3000, 2000)), name="../../evil.php")
    assert r.status_code == 201, r.text
    img = r.json()
    assert "evil" not in img["url"] and img["url"].endswith(".webp") and img["position"] == 0
    assert "key" not in img

    for url, longest in ((img["url"], 1600), (img["thumb_url"], 480)):
        got = await client.get(media_path(url))
        assert got.status_code == 200
        assert got.headers["content-type"] == "image/webp"
        assert got.headers["cache-control"] == "public, max-age=31536000, immutable"
        assert got.headers["x-content-type-options"] == "nosniff"
        decoded = Image.open(io.BytesIO(got.content))
        assert decoded.format == "WEBP" and max(decoded.size) == longest

    detail = (await client.get(f"/listings/{lid}")).json()
    assert detail["images"] == [img]
    assert (await client.get("/listings")).json()["items"][0]["images"] == [img]


async def test_exif_gps_and_payload_are_removed_and_rotation_applied(client, world):
    owner, _, lid = world
    exif = Image.Exif()
    exif[0x0112] = 6  # orientation: rotate 90 degrees
    exif[0x010F] = "SecretCameraMaker"
    exif[0x8825] = {1: "N", 2: (23.0, 46.0, 12.0), 3: "E", 4: (90.0, 21.0, 5.0)}  # GPS
    original = picture(size=(400, 200), exif=exif) + b"<?php system($_GET['c']); ?>"
    assert Image.open(io.BytesIO(original)).getexif().get_ifd(0x8825)  # the input really carries GPS

    img = (await upload(client, owner, lid, original)).json()
    for url in (img["url"], img["thumb_url"]):
        body = (await client.get(media_path(url))).content
        assert b"SecretCameraMaker" not in body and b"<?php" not in body and b"EXIF" not in body
        decoded = Image.open(io.BytesIO(body))
        assert not decoded.getexif() and "exif" not in decoded.info
        assert decoded.height > decoded.width


@pytest.mark.parametrize("fmt", ["PNG", "WEBP"])
async def test_png_and_webp_accepted(client, world, fmt):
    owner, _, lid = world
    assert (await upload(client, owner, lid, picture(fmt))).status_code == 201


@pytest.mark.parametrize(
    "data",
    [
        b"<html><script>alert(1)</script></html>",
        b"GIF89a" + b"0" * 64,
        b"RIFF0000WAVE" + b"0" * 64,
        b"\x89PNG\r\n\x1a\n" + b"0" * 64,  # right magic bytes, not an image
        b"\xff\xd8\xff" + b"0" * 64,
        b"",
    ],
    ids=["html", "gif", "wav", "fake-png", "fake-jpeg", "empty"],
)
async def test_wrong_magic_bytes_or_broken_file_rejected(client, world, data):
    owner, _, lid = world
    r = await upload(client, owner, lid, data)
    assert r.status_code == 400 and r.json()["detail"]["code"] == "invalid_image", r.text
    assert stored_files() == []


async def test_truncated_image_rejected(client, world):
    owner, _, lid = world
    whole = picture()
    r = await upload(client, owner, lid, whole[: len(whole) // 2])
    assert r.status_code == 400 and r.json()["detail"]["code"] == "invalid_image", r.text


async def test_oversize_file_and_huge_dimensions_rejected(client, world):
    owner, _, lid = world
    r = await upload(client, owner, lid, picture() + b"0" * (5 * 1024 * 1024))
    assert r.status_code == 400 and r.json()["detail"]["code"] == "file_too_large"
    r = await upload(client, owner, lid, picture("PNG", size=(8000, 6000)))  # small file, 48 megapixels
    assert r.status_code == 400 and r.json()["detail"]["code"] == "image_too_large"
    assert stored_files() == []


async def test_max_six_images(client, world):
    owner, _, lid = world
    for i in range(6):
        r = await upload(client, owner, lid, picture(size=(60, 40)))
        assert r.status_code == 201 and r.json()["position"] == i
    r = await upload(client, owner, lid, picture(size=(60, 40)))
    assert r.status_code == 400 and r.json()["detail"]["code"] == "too_many_images"
    assert len(stored_files()) == 12


async def test_only_owner_can_add_reorder_delete(client, totp_clock, world):
    owner, other, lid = world
    img = (await upload(client, owner, lid, picture())).json()
    order = {"image_ids": [img["id"]]}

    assert (await upload(client, other, lid, picture())).status_code == 403
    assert (await client.delete(f"/listings/{lid}/images/{img['id']}", headers=other["headers"])).status_code == 403
    assert (await client.patch(f"/listings/{lid}/images/order", headers=other["headers"], json=order)).status_code == 403
    assert (await client.delete(f"/listings/{lid}", headers=other["headers"])).status_code == 403

    assert (await client.post(f"/listings/{lid}/images", files={"file": ("a.jpg", picture(), "image/jpeg")})).status_code == 401
    assert (await client.delete(f"/listings/{lid}/images/{img['id']}")).status_code == 401
    assert (await client.patch(f"/listings/{lid}/images/order", json=order)).status_code == 401

    unverified = await h.register(client, totp_clock)
    assert (await upload(client, unverified, lid, picture())).status_code == 403

    # IDOR: someone else's image id addressed through a listing I do own
    mine = await h.make_listing(client, other, await h.first_institution_id())
    r = await client.delete(f"/listings/{mine['id']}/images/{img['id']}", headers=other["headers"])
    assert r.status_code == 404 and r.json()["detail"]["code"] == "image_not_found"
    r = await client.patch(f"/listings/{mine['id']}/images/order", headers=other["headers"], json=order)
    assert r.status_code == 400

    assert (await upload(client, owner, str(uuid.uuid4()), picture())).status_code == 404
    assert len(stored_files()) == 2


async def test_reorder_and_delete(client, world):
    owner, _, lid = world
    a, b, c = [(await upload(client, owner, lid, picture(size=(60, 40)))).json() for _ in range(3)]
    url = f"/listings/{lid}/images/order"
    r = await client.patch(url, headers=owner["headers"], json={"image_ids": [c["id"], a["id"], b["id"]]})
    assert r.status_code == 200, r.text
    assert [i["id"] for i in (await client.get(f"/listings/{lid}")).json()["images"]] == [c["id"], a["id"], b["id"]]
    for bad in ([a["id"], b["id"]], [a["id"], a["id"], b["id"]], [a["id"], b["id"], str(uuid.uuid4())]):
        r = await client.patch(url, headers=owner["headers"], json={"image_ids": bad})
        assert r.status_code == 400 and r.json()["detail"]["code"] == "invalid_image_order"

    assert (await client.delete(f"/listings/{lid}/images/{a['id']}", headers=owner["headers"])).status_code == 204
    left = (await client.get(f"/listings/{lid}")).json()["images"]
    assert [(i["id"], i["position"]) for i in left] == [(c["id"], 0), (b["id"], 1)]
    assert (await client.get(media_path(a["url"]))).status_code == 404
    assert len(stored_files()) == 4


async def test_deleting_listing_hides_it_and_keeps_the_photos_for_restore(client, world):
    owner, _, lid = world
    img = (await upload(client, owner, lid, picture())).json()
    await upload(client, owner, lid, picture())
    assert len(stored_files()) == 4
    assert (await client.delete(f"/listings/{lid}", headers=owner["headers"])).status_code == 204
    assert len(stored_files()) == 4  # removed 30 days later by services/listings.purge_deleted
    assert (await client.get(media_path(img["url"]))).status_code == 200
    assert (await client.get(f"/listings/{lid}")).status_code == 404  # gone for visitors
    assert (await client.get(f"/listings/{lid}", headers=owner["headers"])).status_code == 200  # theirs to look at and restore
    r = await upload(client, owner, lid, picture())
    assert r.status_code == 400 and r.json()["detail"]["code"] == "listing_unavailable"


async def test_client_cannot_inject_image_keys(client, world):
    owner, _, _ = world
    r = await client.post(
        "/listings", headers=owner["headers"],
        json={"kind": "book", "title": "Physics", "condition": "good", "price": "10", "image_keys": ["kyc/x.png"], "images": [{"key": "kyc/x.png"}]},
    )
    assert r.status_code == 201 and r.json()["images"] == []


async def test_nid_images_are_not_reachable_through_media(client, totp_clock):
    u = await h.register(client, totp_clock, account_type="delivery")
    assert (await h.submit_kyc(client, u, "1234567890")).status_code == 201
    nid_file = next((Path(get_settings().storage_dir) / "kyc").rglob("*.png"))
    assert stored_files() == []  # NID images are not written to public storage
    owner = nid_file.parent.name
    for path in (
        f"/media/kyc/{owner}/{nid_file.name}",
        f"/media/listings/..%2F..%2Fkyc%2F{owner}/{nid_file.name}",
        f"/media/listings/{'0' * 32}/..%2F..%2F..%2Fkyc%2F{owner}%2F{nid_file.name}",
    ):
        assert (await client.get(path)).status_code in (404, 422), path
    with pytest.raises(FileNotFoundError):
        await get_storage().get_stream(f"../kyc/{owner}/{nid_file.name}")


async def test_s3_storage_calls():
    import boto3

    s3 = boto3.client("s3", region_name="us-east-1", aws_access_key_id="test", aws_secret_access_key="test")
    storage = S3Storage(Settings(storage_backend="s3", s3_bucket="bucket"), client=s3)
    with Stubber(s3) as stub:
        stub.add_response("put_object", {}, {"Bucket": "bucket", "Key": "k", "Body": b"abc", "ContentType": "image/webp"})
        stub.add_response("get_object", {"Body": StreamingBody(io.BytesIO(b"abc"), 3)}, {"Bucket": "bucket", "Key": "k"})
        stub.add_client_error("get_object", service_error_code="NoSuchKey", http_status_code=404)
        stub.add_response("delete_object", {}, {"Bucket": "bucket", "Key": "k"})
        await storage.put("k", b"abc", "image/webp")
        assert b"".join([c async for c in await storage.get_stream("k")]) == b"abc"
        with pytest.raises(FileNotFoundError):
            await storage.get_stream("missing")
        await storage.delete("k")
        stub.assert_no_pending_responses()
    assert "Signature" in await storage.signed_url("k")
    with pytest.raises(RuntimeError):
        S3Storage(Settings(storage_backend="s3", s3_bucket=""))
