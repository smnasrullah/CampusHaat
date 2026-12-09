"""NID images live in durable private storage. On a free web service the local disk is wiped on every deploy, restart
or sleep, so with STORAGE_BACKEND=s3 they go to the private bucket under kyc/. The rules stay: admin-only, every
view audited, no-store, nothing left behind when a submission fails, and no key outside kyc/ is ever read."""
import re
import uuid
from pathlib import Path

import pytest
from botocore.exceptions import ClientError
from sqlalchemy import select, update

from app.api.routers import admin as admin_router
from app.api.routers import kyc as kyc_router
from app.core import storage
from app.core.config import Settings, get_settings
from app.core.db import SessionLocal
from app.models import AuditLog, KycSubmission
from tests import helpers as h

KEY = re.compile(r"kyc/[0-9a-f-]{36}/[0-9a-f]{32}\.png")


class MemoryS3:
    """The calls S3Storage makes, kept in a dict."""

    class exceptions:  # noqa: N801 - boto3's shape
        class NoSuchKey(Exception):
            pass

    def __init__(self, fail_after: int | None = None):
        self.objects: dict[str, tuple[bytes, str]] = {}
        self.reads: list[str] = []
        self.fail_after = fail_after

    def put_object(self, Bucket, Key, Body, ContentType):  # noqa: N803 - boto3 names
        if self.fail_after is not None and len(self.objects) >= self.fail_after:
            raise ClientError({"Error": {"Code": "500"}}, "PutObject")
        self.objects[Key] = (Body, ContentType)

    def get_object(self, Bucket, Key):  # noqa: N803
        self.reads.append(Key)
        if Key not in self.objects:
            raise self.exceptions.NoSuchKey(Key)
        body = self.objects[Key][0]

        class Body:
            def iter_chunks(self, size):
                yield body

        return {"Body": Body()}

    def delete_object(self, Bucket, Key):  # noqa: N803
        self.objects.pop(Key, None)


@pytest.fixture
def bucket(monkeypatch):
    def use(**kw) -> MemoryS3:
        mem = MemoryS3(**kw)
        store = storage.KycStorage(storage.S3Storage(Settings(storage_backend="s3", s3_bucket="private"), client=mem))
        for module in (kyc_router, admin_router):
            monkeypatch.setattr(module, "get_kyc_storage", lambda: store)
        return mem

    return use


def _local_nid_files() -> list[Path]:
    folder = Path(get_settings().storage_dir) / "kyc"
    return [p for p in folder.rglob("*") if p.is_file()] if folder.exists() else []


async def _submitted(client, totp_clock, nid: str) -> tuple[dict, str]:
    u = await h.register(client, totp_clock, account_type="delivery")
    r = await h.submit_kyc(client, u, nid)
    assert r.status_code == 201, r.text
    return u, r.json()["id"]


async def _file_views(kid: str) -> int:
    async with SessionLocal() as db:
        return len((await db.execute(select(AuditLog).where(AuditLog.target_id == kid, AuditLog.action == "admin.kyc_file_view"))).all())


async def test_nid_images_go_to_the_private_bucket_not_the_local_disk(client, totp_clock, bucket):
    mem = bucket()
    before = _local_nid_files()
    u, _ = await _submitted(client, totp_clock, "1990123456801")
    assert _local_nid_files() == before
    assert len(mem.objects) == 2
    for key, (body, content_type) in mem.objects.items():
        assert KEY.fullmatch(key) and key.startswith(f"kyc/{u['id']}/")
        assert body == h.PNG and content_type == "image/png"


async def test_admin_streams_the_image_from_the_bucket_and_it_is_audited(client, totp_clock, bucket):
    bucket()
    admin = await h.make_admin(client, totp_clock)
    _, kid = await _submitted(client, totp_clock, "1990123456802")
    r = await client.get(f"/admin/kyc/{kid}/file/front", headers=admin["headers"])
    assert r.status_code == 200, r.text
    assert r.content == h.PNG
    assert r.headers["content-type"] == "image/png"
    assert r.headers["cache-control"] == "no-store"
    assert await _file_views(kid) == 1


async def test_only_admins_reach_the_bucket(client, totp_clock, bucket):
    mem = bucket()
    u, kid = await _submitted(client, totp_clock, "1990123456803")
    r = await client.get(f"/admin/kyc/{kid}/file/front", headers=u["headers"])
    assert r.status_code == 403
    assert mem.reads == []


async def test_a_missing_object_is_404_and_not_audited(client, totp_clock, bucket):
    mem = bucket()
    admin = await h.make_admin(client, totp_clock)
    _, kid = await _submitted(client, totp_clock, "1990123456804")
    mem.objects.clear()  # e.g. a file written to a wiped disk before the move
    r = await client.get(f"/admin/kyc/{kid}/file/front", headers=admin["headers"])
    assert r.status_code == 404 and r.json()["detail"]["code"] == "file_not_found"
    assert await _file_views(kid) == 0


@pytest.mark.parametrize("bad", ["listings/" + "a" * 32 + "/" + "b" * 32 + ".webp", "kyc/../backups/x.dump", "backups/campushaat.dump"])
async def test_a_key_outside_kyc_is_never_read(client, totp_clock, bucket, bad):
    mem = bucket()
    admin = await h.make_admin(client, totp_clock)
    _, kid = await _submitted(client, totp_clock, "1990123456805")
    async with SessionLocal() as db:
        await db.execute(update(KycSubmission).where(KycSubmission.id == uuid.UUID(kid)).values(front_key=bad))
        await db.commit()
    mem.objects[bad] = (b"secret", "application/octet-stream")
    r = await client.get(f"/admin/kyc/{kid}/file/front", headers=admin["headers"])
    assert r.status_code == 404
    assert bad not in mem.reads


async def test_a_failed_upload_leaves_nothing_in_the_bucket(client, totp_clock, bucket):
    mem = bucket(fail_after=1)  # the front image is stored, the back image fails
    u = await h.register(client, totp_clock, account_type="delivery")
    assert (await h.submit_kyc(client, u, "1990123456806")).status_code == 500
    assert mem.objects == {}
    async with SessionLocal() as db:
        assert (await db.execute(select(KycSubmission).where(KycSubmission.user_id == uuid.UUID(u["id"])))).first() is None


async def test_kyc_storage_is_the_private_bucket_on_s3_and_the_kyc_folder_locally(settings, tmp_path):
    settings(storage_backend="s3", s3_bucket="private")
    storage.get_kyc_storage.cache_clear()
    try:
        s3 = storage.get_kyc_storage()
        assert isinstance(s3, storage.KycStorage) and isinstance(s3.inner, storage.S3Storage) and s3.inner.bucket == "private"
        settings(storage_backend="local", storage_dir=str(tmp_path))
        storage.get_kyc_storage.cache_clear()
        local = storage.get_kyc_storage()
        key = storage.kyc_key(uuid.uuid4(), ".png")
        await local.put(key, b"img", "image/png")
        assert (tmp_path / key).read_bytes() == b"img"  # the same layout as before: storage_dir/kyc/<owner>/<name>
        assert b"".join([c async for c in await local.get_stream(key)]) == b"img"
        await local.delete(key)
        assert not (tmp_path / key).exists()
        (tmp_path / "public").mkdir()
        (tmp_path / "public" / "x.png").write_bytes(b"pub")
        for bad in ("public/x.png", "kyc/../public/x.png", "kyc/x.png"):
            with pytest.raises(FileNotFoundError):
                await local.get_stream(bad)
            with pytest.raises(FileNotFoundError):
                await local.put(bad, b"x", "image/png")
    finally:
        storage.get_kyc_storage.cache_clear()
