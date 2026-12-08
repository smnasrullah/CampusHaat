---
name: campushaat-i18n
description: Use whenever adding or changing user-facing text in CampusHaat - UI strings, labels, error messages, backend error codes, or the en.json / bn.json files.
---

# Bilingual strings

- Locale files: `frontend/src/i18n/en.json` and `frontend/src/i18n/bn.json`. Bangla is the default language.
- Text that only some screens show is kept out of the main bundle in `audit.{en,bn}.json` and `policies.{en,bn}.json` (same folder).
- No literal user-facing text in components; use `t('section.key')`.
- Add every key to both files in the same change. The Bangla value is real Bangla, not a copy of the English.
- A backend `AppError` code needs `errors.<code>` in both files.
- Numbers, money and dates go through `num`, `taka` and `dateFmt` from `frontend/src/i18n/index.ts`.
- Bangla text is often longer than English: check the screen at 360px.

## Verify
From the repository root:

```
cd frontend && npm run i18n
```

It exits non-zero on a key missing from either file, an empty value, mismatched `{{placeholders}}`, a key the code uses
that does not exist, and a backend error code, audit action or notification type with no words. It does not find
hard-coded strings; check those in the diff.
