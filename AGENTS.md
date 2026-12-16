# AGENTS.md — TodayBrief (Daily Work Knowledge Hub)

## Overview
**TodayBrief** is a local-first personal Daily Work Knowledge Hub that aggregates signals from **Jira**, **Bitbucket**, and **Outlook** (Jira & Bitbucket notification emails), deduplicates them into a unified canonical work graph, scores them deterministically, and generates an actionable **"What I Should Do Today"** plan with a local web dashboard and CLI/JSON/Markdown brief output.

## Planned Workspace Structure
- `shared/` — Shared TypeScript types, Zod schemas, canonical key helpers, and pure deterministic priority scorer (`shared/scoring.ts`)
- `server/` — Node.js + TypeScript + Hono/Fastify API server, SQLite persistence (`data/`), read-only connectors (`server/connectors/`), and brief synthesizer (`server/brief/`)
- `src/` — React + TypeScript + Vite + Tailwind CSS + Zustand local web dashboard
- `data/` — Gitignored local SQLite DB + generated `today_brief.json` & `today_brief.md`
- `.agents/` — Workspace-scoped Antigravity governance (ECC rules/skills/agents/workflows + `design-taste-frontend` anti-slop UI craft)

## Planned Scripts (`package.json`)
- `npm run dev` — Run backend API server (`http://localhost:4811`) and Vite frontend (`http://localhost:4810`) concurrently
- `npm run sync` — Run headless incremental ingestion and write `data/today_brief.json` & `data/today_brief.md`
- `npm run brief` — Print today's prioritized execution plan to the terminal
- `npm run test` — Run Vitest unit tests (deduplication, Outlook signal parser, deterministic scorer, mechanical harness)
- `npm run typecheck` — Run strict TypeScript typechecking across `shared/`, `server/`, and `src/`
- `npm run harness` — Run deterministic static invariant checks (`scripts/harness-check.mjs`)
- `npm run check` — Single verification gate (`harness` + `typecheck` + `test` + `build`)

## Canonical Keys & Cross-Source Clustering
- **Jira Issue:** `jira:<ISSUE_KEY>` (e.g., `jira:WFM-1234`)
- **Bitbucket PR:** `bb:<REPO_SLUG>#<PR_ID>` (e.g., `bb:wfm-bsd-client-next#842`)
- **Cross-Source Clustering:** Automatically extract Jira keys matching `[A-Z]{2,10}-\d+` from Bitbucket PR titles, branch names, commit headers, and Outlook email subjects/bodies so related Jira issues, PRs, and notification emails merge into one unified Work Cluster with a chronological signal trail.

## Governance: ECC + Taste (Anti-Slop)
- **Core Invariants (`.agents/rules/00-core-invariants.md`):** Always-on rules enforcing secret/data hygiene, strictly read-only external connectors, deterministic priority scoring before any LLM summarization, and canonical ID + deep-link citations on every action.
- **Stack & ECC Conventions (`.agents/rules/01-stack-conventions.md`, `common-code-review.md`, `typescript-*.md`):** Strict TypeScript, Zod boundary validation, TDD (`tdd-workflow`), verification (`verification-loop`), and security hygiene (`security-review`).
- **UI Craft & Anti-Slop (`.agents/rules/02-taste-anti-slop.md`, `.agents/skills/design-taste-frontend/`):** Tactile Developer Command Center / Swiss-Japanese Editorial Utilitarian aesthetic, keyboard-first navigation (`j`/`k`, `x`, `s`, `/`, `r`), `tabular-nums` alignment, and zero AI-slop tropes.
