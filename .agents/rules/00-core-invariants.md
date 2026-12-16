---
trigger: always_on
---

# Core Project Invariants — TodayBrief

1. **Secret & Data Hygiene (Non-Negotiable):**
   - Never hardcode or commit API tokens, Outlook credentials, OAuth secrets, or raw corporate email/ticket dumps.
   - Keep `.env`, `.env.*` (except `.env.example`), `data/*.db`, `data/*.db-shm`, `data/*.db-wal`, `data/*.json`, and `data/*.md` in `.gitignore`.

2. **Strictly Read-Only External Connectors:**
   - All external connectors (Jira, Bitbucket, Outlook via Microsoft Graph or IMAP) MUST use strictly **read-only** scopes and operations.
   - Never mutate remote Jira issues, Bitbucket PRs, or Outlook messages from this application.

3. **Deterministic Priority Before LLM Synthesis:**
   - Always compute deterministic priority scores (`shared/scoring.ts`) **before** any optional LLM summarization step.
   - Critical blockers, failed PR builds, and overdue reviews must never be dropped, reordered out of band, or hallucinated away.

4. **Traceable Action Citations:**
   - Every recommended action in the Today Brief (JSON, Markdown, CLI, and web UI) MUST cite its canonical source ID (e.g., `WFM-1234`, `PR #842`) and a valid deep link URL.

5. **Code Over Prose (Inverse Trust Pyramid):**
   - Push recurring invariants down from Markdown rules into deterministic mechanical checks (`scripts/harness-check.mjs`, strict `tsconfig.json`, and Vitest tests).
   - Run `npm run check` (`harness` + `typecheck` + `test` + `build`) as the single verification gate before shipping changes.
