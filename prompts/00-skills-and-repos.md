# Skills, plugins and repos to install before Phase 0

Install commands change over time — check each repo's README if one fails.

## Must-have
| What | Why | Install |
|---|---|---|
| **anthropics/skills** (github.com/anthropics/skills) | official skills: `frontend-design` (non-generic UI), `webapp-testing` (Playwright), `skill-creator`, `mcp-builder`, docx/pdf/xlsx/pptx, `theme-factory`, `web-artifacts-builder` | `/plugin marketplace add anthropics/skills` then `/plugin install document-skills@anthropic-agent-skills` (and the example-skills plugin for frontend-design / webapp-testing) |
| **obra/superpowers** (github.com/obra/superpowers) | disciplined workflow: brainstorming → writing-plans → TDD → systematic-debugging → verification-before-completion → code-review, git worktrees | `/plugin marketplace add obra/superpowers-marketplace` then `/plugin install superpowers@superpowers-marketplace` |
| **forrestchang/andrej-karpathy-skills** | short rules that stop over-engineering and surprise edits | copy its `CLAUDE.md` guidance into your CLAUDE.md or install as a plugin per its README |

## Useful catalogues (browse, copy only what you need)
- github.com/hesreallyhim/awesome-claude-code — slash commands, hooks, workflows
- github.com/travisvn/awesome-claude-skills
- github.com/ComposioHQ/awesome-claude-skills
- github.com/alirezarezvani/claude-skills

## MCP servers worth adding (optional)
- **Playwright MCP** (browser tests, Phase 9) — `claude mcp add playwright npx @playwright/mcp@latest`
- **PostgreSQL MCP** (read-only inspection of your dev DB) — add with a read-only DB user only
- **GitHub MCP / `gh` CLI** for PRs and issues

## Skills to create yourself (use `skill-creator`)
1. `campushaat-order-state` — "when touching orders, read `services/order_state.py` + `docs/03-WORKFLOWS.md`, update both and the tests".
2. `campushaat-i18n` — "every string in en.json AND bn.json; run the key-parity script".
3. `campushaat-security-review` — checklist from `docs/06-SECURITY.md`.

## Safety
Skills and plugins can run code. Read a skill's `SKILL.md` before installing; prefer repos with many stars and recent commits; never install one that asks for your secrets.
