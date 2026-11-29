"""Work files (milestone deliverables): an allow-list checked by extension AND content. They are stored privately under
random keys and only ever served as downloads (never rendered inside the app's origin)."""
import re
import unicodedata
from dataclasses import dataclass

from fastapi import UploadFile

from app.core.errors import bad_request

_ZIP = (b"PK\x03\x04", b"PK\x05\x06")
_MAGIC: dict[str, tuple[bytes, ...]] = {
    "pdf": (b"%PDF-",),
    "zip": _ZIP, "docx": _ZIP, "xlsx": _ZIP, "pptx": _ZIP,
    "png": (b"\x89PNG\r\n\x1a\n",),
    "jpg": (b"\xff\xd8\xff",), "jpeg": (b"\xff\xd8\xff",),
    "webp": (b"RIFF",),
}
_TEXT = {"txt", "md", "csv"}
ALLOWED = sorted({*_MAGIC, *_TEXT})
MAX_NAME = 120


@dataclass(frozen=True)
class CheckedFile:
    name: str  # for display and the download header only; never used to build a storage key
    ext: str
    data: bytes


def clean_name(name: str) -> str:
    base = re.split(r"[\\/]", unicodedata.normalize("NFC", name or ""))[-1]
    # control and format characters (including right-to-left overrides that disguise an extension)
    base = "".join(ch for ch in base if not unicodedata.category(ch).startswith("C")).strip(" .")
    if len(base) > MAX_NAME:
        stem, dot, ext = base.rpartition(".")
        base = f"{stem[: MAX_NAME - len(ext) - 1]}.{ext}" if dot and len(ext) < 10 else base[:MAX_NAME]
    return base


async def read_work_file(upload: UploadFile, max_bytes: int) -> CheckedFile:
    data = await upload.read(max_bytes + 1)
    if len(data) > max_bytes:
        raise bad_request("work_file_too_large")
    name = clean_name(upload.filename or "")
    ext = name.rpartition(".")[2].lower() if "." in name else ""
    if not data or ext not in ALLOWED:
        raise bad_request("invalid_work_file")
    if ext in _TEXT:
        try:
            ok = "\x00" not in data.decode("utf-8")
        except UnicodeDecodeError:
            ok = False
    else:
        ok = data.startswith(_MAGIC[ext]) and (ext != "webp" or data[8:12] == b"WEBP")
    if not ok:
        raise bad_request("invalid_work_file")
    return CheckedFile(name=name, ext=ext, data=data)
