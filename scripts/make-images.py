"""Turn one downloaded photo into the web files the site serves: AVIF and WebP at several widths, each under the size limit,
with the metadata stripped, and record its size, widths, dominant colour and alt texts in frontend/src/lib/photos.json.

    backend/.venv/Scripts/python scripts/make-images.py SOURCE.jpg --id campus-library \
        --alt-en "Shelves of books in a library" --alt-bn "লাইব্রেরির তাকে সাজানো বই" [--crop 16:9] [--widths 480 960 1440]

Outputs frontend/public/images/<id>-<width>.avif|webp. Afterwards add the photo's row to frontend/public/credits.json
(source page, author, licence, date, edits) and run `npm run credits` in frontend/: it fails for an image with no row.
The original is not kept in the repository. Pillow only (already a backend dependency).
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "frontend" / "public" / "images"
MANIFEST = ROOT / "frontend" / "src" / "lib" / "photos.json"
LIMIT_KB = 150


def crop_to(im: Image.Image, ratio: str) -> Image.Image:
    w, h = (float(x) for x in ratio.split(":"))
    target = w / h
    cur = im.width / im.height
    if abs(cur - target) < 0.005:
        return im
    if cur > target:  # too wide: trim the sides
        new_w = round(im.height * target)
        left = (im.width - new_w) // 2
        return im.crop((left, 0, left + new_w, im.height))
    new_h = round(im.width / target)  # too tall: trim top and bottom (a little more from the bottom)
    top = (im.height - new_h) // 3
    return im.crop((0, top, im.width, top + new_h))


def dominant(im: Image.Image) -> str:
    r, g, b = im.convert("RGB").resize((1, 1), Image.Resampling.BOX).getpixel((0, 0))
    return f"#{r:02x}{g:02x}{b:02x}"


def encode(im: Image.Image, path: Path, fmt: str, max_kb: float) -> int:
    for q in range(80, 29, -5):
        im.save(path, fmt, quality=q, **({"speed": 6} if fmt == "AVIF" else {"method": 6}))
        if path.stat().st_size / 1024 <= max_kb:
            return q
    raise SystemExit(f"{path.name}: still over {max_kb} kB at quality 30; use a smaller width or a simpler photo")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("source", type=Path)
    ap.add_argument("--id", required=True, help="lower-case words and dashes, e.g. campus-library")
    ap.add_argument("--alt-en", required=True)
    ap.add_argument("--alt-bn", required=True)
    ap.add_argument("--crop", help="aspect ratio such as 16:9 or 4:3 (centre crop)")
    ap.add_argument("--widths", type=int, nargs="+", default=[480, 960, 1440])
    ap.add_argument("--max-kb", type=float, default=140, help=f"per file; the hard limit is {LIMIT_KB}")
    a = ap.parse_args()
    if not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", a.id):
        sys.exit("--id: lower-case letters, digits and single dashes only")
    if a.max_kb > LIMIT_KB:
        sys.exit(f"--max-kb cannot exceed {LIMIT_KB}")

    im = ImageOps.exif_transpose(Image.open(a.source)).convert("RGB")
    if a.crop:
        im = crop_to(im, a.crop)
    OUT.mkdir(parents=True, exist_ok=True)
    widths = sorted({w for w in a.widths if w <= im.width} or {im.width})
    for w in widths:
        h = round(im.height * w / im.width)
        small = im.resize((w, h), Image.Resampling.LANCZOS)
        for fmt in ("AVIF", "WEBP"):
            path = OUT / f"{a.id}-{w}.{fmt.lower()}"
            q = encode(small, path, fmt, a.max_kb)
            print(f"{path.name}: {path.stat().st_size / 1024:.0f} kB (quality {q})")

    manifest = json.loads(MANIFEST.read_text("utf-8")) if MANIFEST.exists() else {}
    manifest[a.id] = {"width": widths[-1], "height": round(im.height * widths[-1] / im.width), "widths": widths, "dominant": dominant(im), "alt": {"en": a.alt_en, "bn": a.alt_bn}}
    MANIFEST.write_text(json.dumps(dict(sorted(manifest.items())), ensure_ascii=False, indent=2) + "\n", "utf-8")
    print(f"manifest: {a.id} -> {manifest[a.id]['width']}x{manifest[a.id]['height']}, dominant {manifest[a.id]['dominant']}")
    print("next: add the photo's row to frontend/public/credits.json, then `npm run credits`")


if __name__ == "__main__":
    main()
