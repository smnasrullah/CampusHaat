# Phase 2 — Listing images and safe file storage
**Model:** Sonnet 5.5

## Role
Backend + frontend engineer focused on safe uploads.

## Goal
Sellers can add up to 6 photos per listing; buyers see a gallery. Storage is behind an interface so local disk (dev) and S3/MinIO (prod) are swappable. NID images keep using the private path.

## Technology
FastAPI `UploadFile`, Pillow (re-encode + strip EXIF + thumbnails), boto3/aioboto3 (S3 API, MinIO in docker-compose), React.

## Instructions
1. Create `app/core/storage.py` with `Storage` protocol (`put`, `get_stream`, `delete`, `signed_url`) + `LocalStorage` + `S3Storage`; choose by config.
2. Table `listing_images(id, listing_id, key, thumb_key, position)` + Alembic migration. Max 6 images, 5 MB each.
3. Validate by magic bytes (reuse `save_private_image` logic), **re-encode with Pillow** to WebP/JPEG (this strips EXIF GPS and any payload), generate 480px thumb. Random UUID file names; never use the uploaded name.
4. Public listing images served via cache-friendly URLs; NID images stay admin-only and never public.
5. Frontend: drag-and-drop uploader with previews and reorder in the sell form; gallery with keyboard navigation in listing detail; `loading="lazy"`, width/height set (no layout shift); `ListingCard` shows the thumb.
6. Tests: wrong magic bytes rejected, oversize rejected, EXIF removed, only the owner can add/delete, deleting a listing removes files.
7. Add MinIO service to `docker-compose.yml` (dev profile) and document env vars in `.env.example`.

## Done when
Upload → see in card + detail works in browser (screenshot), tests green, `make lint test build` green.
