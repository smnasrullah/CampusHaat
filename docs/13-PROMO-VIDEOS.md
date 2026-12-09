# Promo videos (`promo/`)

Two 20-second videos (Part 1 "ক্যাম্পাসের সব বই-যন্ত্রপাতি এক জায়গায়", Part 2 "কাজ, ডেলিভারি ও নিরাপত্তা"), 3840×2160 at 30 fps, plus 9:16 (2160×3840) versions. Built with Remotion in an isolated package: `promo/` has its own `package.json` and is not imported by `frontend/` or `backend/`.

## What is real and what is drawn
- **Real:** the logo geometry (same SVG as `components/brand/Logo.tsx`), the dark-theme tokens (`src/theme.ts` copies `index.css` `.dark`), Hind Siliguri / Inter, and screenshots of the running site (`public/ui/*.png`: header, hero, search, category tiles, university picker). Only reference-data areas are captured; no listing, price, name or review is ever captured.
- **Drawn:** campus, people, couriers, job and result cards. Cards use shapes only (no prices, ratings or names). Every claim matches a built feature: bicycle / motorbike / van couriers with their own fee and time, NID-verified and admin-approved couriers, Authenticator verification, encrypted chat, task / project / private posts.

## Commands (run in `promo/`)
| Step | Command |
|---|---|
| install | `npm install` |
| refresh site screenshots (stack on :8080) | `npm run capture` |
| preview | `npm run studio` |
| check frames | `node scripts/stills.mjs Part1 60,200 0.5` (out/stills) |
| music + sfx (original, generated in code) | `node scripts/synth.mjs` |
| subtitles | `node scripts/subs.mjs` -> `subs/part{1,2}.{bn,en}.srt` |
| render silent 4K | `node scripts/render.mjs [Part1,Part2,Part1-9x16,Part2-9x16] [--clean]` |
| add audio, -14 LUFS | `node scripts/mix.mjs` |

`--clean` renders without burned-in subtitles. `PROMO_SITE_URL=example.com` sets the end-card link.

## Voice-over
Not generated here. Put `audio/voice_part1.mp3` and `audio/voice_part2.mp3` (see the SSML and script in the brief), run `mix.mjs`: the music ducks under the voice and loudness is normalised (two-pass, -14 LUFS, -1 dBTP). Cue times and subtitle timing live in `src/timeline.json`; when the real voice timing differs, edit it, then re-run `subs.mjs` and `render.mjs`.

## Licensing
Remotion is free for individuals and small companies, otherwise needs a company licence: check https://www.remotion.dev/license before commercial use. Music and sound effects are synthesised by `scripts/synth.mjs`: no third-party audio.
