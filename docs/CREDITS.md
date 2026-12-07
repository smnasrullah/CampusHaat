# Image credits

Every picture on CampusHaat is one of two things:

1. **An original SVG illustration drawn in this repository** (`frontend/src/components/art/`, `frontend/src/features/howItWorks/Scenes.tsx`, the logo). They are our own work and need no credit.
2. **A licensed photo** from Unsplash, Pexels or Pixabay, whose licences allow free use. Each one is listed below and in `frontend/public/credits.json` (the file the site's "Image credits" page, `/credits`, reads).

Not allowed: Google Images, screenshots, product photos, logos or mascots of other brands, photos of identifiable public figures, anything without a clear licence, AI-generated images (unless the owner asks). Photos are never used as listings, avatars or reviews.

## The ledger

| File (id) | Source page | Author | Licence | Date | Edits |
|---|---|---|---|---|---|
| *(none yet)* | | | | | |

**Status (7 December 2026):** no photo has been added yet. The pipeline below is built and tested; the owner chooses the photos (see `docs/09-ROADMAP-AND-OPEN-DECISIONS.md`).

## Adding a photo

1. Pick it on Unsplash, Pexels or Pixabay: a campus, books, tools or delivery scene without people's faces and without any brand. Read the author and the licence on **its own page**.
2. Download it (outside the repository), then convert it:
   ```
   backend/.venv/Scripts/python scripts/make-images.py DOWNLOAD.jpg --id campus-books \
       --alt-en "Shelves of textbooks" --alt-bn "তাকে সাজানো পাঠ্যবই" --crop 16:9
   ```
   This writes `frontend/public/images/<id>-480|960|1440.avif|webp` (each under 150 kB, metadata stripped) and records width, height, dominant colour and the alt texts in `frontend/src/lib/photos.json`.
3. Add its row to `frontend/public/credits.json` (`id`, `source_url`, `author`, `licence`, `date`, `edits`, `alt_en`, `alt_bn`) and to the table above.
4. Show it with `<Photo id="campus-books" sizes="…" />` (`components/Photo.tsx`): AVIF then WebP, `srcset`, width and height, the dominant colour as placeholder, lazy unless `priority` (hero: `priority` gives `fetchpriority="high"`). Decorative photos pass `decorative` (`alt=""`).
5. `cd frontend && npm run credits` must pass. CI runs it in the `frontend` job and `make lint` runs it: an image without a ledger row, a row without an image, a file over 150 kB, a source that is not on the three allowed sites, or a missing author, licence, date, edit note or alt text (bn and en) fails the build.

Never hotlink: the site's content security policy only allows images from itself.
