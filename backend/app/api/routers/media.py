"""Public listing photos and profile photos. Intentionally unauthenticated: an <img> carries no access token.

Only keys the server itself generates for listing photos match, so private files (NID images) are unreachable here.
"""
from fastapi import APIRouter, Path
from fastapi.responses import StreamingResponse

from app.core.errors import not_found
from app.core.storage import get_storage

router = APIRouter(prefix="/media", tags=["media"])


@router.get("/listings/{listing_dir}/{name}")
async def listing_photo(
    listing_dir: str = Path(pattern=r"^[0-9a-f]{32}$"),
    name: str = Path(pattern=r"^[0-9a-f]{32}(_t)?\.webp$"),
):
    try:
        stream = await get_storage().get_stream(f"listings/{listing_dir}/{name}")
    except FileNotFoundError as e:
        raise not_found("file_not_found") from e
    # a key is never reused for different bytes, so it can be cached for good
    return StreamingResponse(stream, media_type="image/webp", headers={"Cache-Control": "public, max-age=31536000, immutable"})


@router.get("/avatars/{avatar_dir}/{name}")
async def avatar(
    avatar_dir: str = Path(pattern=r"^[0-9a-f]{32}$"),
    name: str = Path(pattern=r"^[0-9a-f]{32}\.webp$"),
):
    """Profile photos. Like listing photos: only server-made names, and the address is random, so it names nobody."""
    try:
        stream = await get_storage().get_stream(f"avatars/{avatar_dir}/{name}")
    except FileNotFoundError as e:
        raise not_found("file_not_found") from e
    return StreamingResponse(stream, media_type="image/webp", headers={"Cache-Control": "public, max-age=86400"})
