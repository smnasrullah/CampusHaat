"""Image upload validation (all uploads) and re-encoding (public listing photos)."""
import io
from dataclasses import dataclass

from fastapi import UploadFile
from PIL import Image, ImageOps

from app.core.errors import bad_request

MAX_BYTES = 5 * 1024 * 1024
MAX_PIXELS = 40_000_000  # checked from the header, before decoding: stops decompression bombs
FULL_EDGE = 1600
THUMB_EDGE = 480
_MAGIC = {b"\xff\xd8\xff": ".jpg", b"\x89PNG\r\n\x1a\n": ".png", b"RIFF": ".webp"}


async def read_image_upload(upload: UploadFile) -> tuple[bytes, str]:
    """Read at most 5 MB and identify the type by magic bytes (never trust the filename/Content-Type)."""
    data = await upload.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise bad_request("file_too_large", "Max 5 MB")
    ext = next((e for magic, e in _MAGIC.items() if data.startswith(magic)), None)
    if ext is None or (ext == ".webp" and data[8:12] != b"WEBP"):
        raise bad_request("invalid_image", "Only JPG, PNG or WEBP images")
    return data, ext


def check_decodable(data: bytes) -> None:
    """Prove the bytes really are an image: magic bytes alone prove nothing. The file is kept as uploaded (an NID photo
    is evidence). CPU bound: call it in a thread."""
    try:
        with Image.open(io.BytesIO(data), formats=("JPEG", "PNG", "WEBP")) as img:
            if img.width * img.height > MAX_PIXELS:
                raise bad_request("image_too_large", "Max 40 megapixels")
            img.load()
    except Image.DecompressionBombError as e:
        raise bad_request("image_too_large", "Max 40 megapixels") from e
    except (OSError, SyntaxError, ValueError) as e:
        raise bad_request("invalid_image", "Only JPG, PNG or WEBP images") from e


@dataclass(frozen=True)
class EncodedImage:
    full: bytes
    thumb: bytes


def _webp(img: Image.Image) -> bytes:
    out = io.BytesIO()
    img.save(out, "WEBP", quality=82, method=4)
    return out.getvalue()


def reencode(data: bytes) -> EncodedImage:
    """Decode to pixels and write fresh WebP files, so EXIF (GPS), ICC, XMP and appended payloads are not carried over.
    CPU bound: call it in a thread."""
    try:
        with Image.open(io.BytesIO(data), formats=("JPEG", "PNG", "WEBP")) as src:
            if src.width * src.height > MAX_PIXELS:
                raise bad_request("image_too_large", "Max 40 megapixels")
            src.load()
            img = ImageOps.exif_transpose(src)  # apply the camera rotation before the tag is dropped
            img = img.convert("RGBA" if img.has_transparency_data else "RGB")
        img.info.clear()
        img.thumbnail((FULL_EDGE, FULL_EDGE))
        full = _webp(img)
        img.thumbnail((THUMB_EDGE, THUMB_EDGE))
        return EncodedImage(full=full, thumb=_webp(img))
    except Image.DecompressionBombError as e:
        raise bad_request("image_too_large", "Max 40 megapixels") from e
    except (OSError, SyntaxError, ValueError) as e:  # truncated or malformed file
        raise bad_request("invalid_image", "Only JPG, PNG or WEBP images") from e
