---
trigger: glob
globs:
  - "src/**/*"
  - "server/**/*"
  - "shared/**/*"
---

# Stack & Architecture Conventions

- **Strict TypeScript:** `strict: true` across `shared/`, `server/`, and `src/`. Avoid `any`; model unknowns explicitly and narrow with Zod.
- **Boundary Validation:** Validate every external connector payload, API request/response, and configuration input with Zod schemas defined in `shared/`.
- **Backend & Persistence:** Node.js + TypeScript + Hono (or Fastify) + local SQLite (`better-sqlite3` or `node:sqlite`) stored under `data/`.
- **Frontend:** React + TypeScript + Vite + Tailwind CSS + Zustand.
- **Canonical Work Graph Keys:**
  - Jira Issue: `jira:<ISSUE_KEY>` (e.g., `jira:WFM-1234`)
  - Bitbucket PR: `bb:<REPO_SLUG>#<PR_ID>` (e.g., `bb:wfm-bsd-client-next#842`)
  - Cross-source clustering: extract Jira keys matching `[A-Z]{2,10}-\d+` from PR titles, branch names, commit headers, and Outlook subjects/bodies.
- **Verification Gate:** Vitest unit tests must cover cross-source deduplication, Outlook signal parsing, and deterministic scoring. Both `npm run typecheck` and `npm test` must pass before completing any phase.
