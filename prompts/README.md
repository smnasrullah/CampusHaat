# Claude Code prompt pack

How to use: open the project folder in a terminal, run `claude`, then paste **one phase file at a time**. Finish a phase (tests green, committed) before the next. Phase 0 first.

## Which model for which prompt
| Model | Use for | Phases |
|---|---|---|
| **Fable 5.2 / Opus 5.5** (strongest; use Fable if your plan has it) | security, money, architecture, audits — mistakes here are expensive | 3, 4, 5, 10 |
| **Sonnet 5.5** (default) | normal feature building, UI, tests, DevOps | 0, 1, 2, 6, 7, 8, 9, 11, 12 |
| **Haiku 5.5** | cheap repetitive work: translations, boilerplate, doc touch-ups | sub-tasks inside 1 and 8 (marked) |

Switch with `/model` inside Claude Code. Use plan mode (`Shift+Tab` twice) for phases 3, 4, 5, 10: read the plan before approving.

## Rules that apply to every phase (already in `CLAUDE.md`)
- No demo/fake data. Reference data only (areas, institutions, categories).
- Never weaken a security control to make a test pass. Never log PII.
- Every new endpoint: auth dependency + test. Every user-facing string: both `en.json` and `bn.json`.
- Run `make lint test build` before saying "done". Show the output.

## Files
| File | What |
|---|---|
| `00-skills-and-repos.md` | skills / plugins / GitHub repos to install first |
| `phase-00-bootstrap.md` … `phase-12-*.md` | the prompts |
| `../CLAUDE.md` | permanent project memory Claude Code reads automatically |
