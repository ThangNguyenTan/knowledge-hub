# Session Handoff — TodayBrief (`C:\KnowledgeHub`)

## 1. Project Snapshot
**TodayBrief** is a local-first Daily Work Knowledge Hub running on Windows (Node.js `v24.19.0`). It aggregates signals from:
- **Jira Data Center:** `https://jira.schwarz` (`/rest/api/2/search`)
- **Bitbucket Data Center:** `https://bitbucket.mgm-tp.com` (`/rest/api/1.0/dashboard/pull-requests` + `/rest/build-status/1.0/commits/{sha}`)
- **Exchange On-Premises OWA:** `https://webmail.mgm-tp.com/owa/#path=/mail` (Classic Exchange 2016/2019 OWA browser session scanner + 1-Click Tab Scanner + EWS/EML/IMAP/Graph fallbacks)
- **OmniRoute AI Gateway:** `http://localhost:20128/v1` (model `auto`, optional `OMNIROUTE_API_KEY`)

---

## 2. Governance & Non-Negotiable Invariants
Workspace rules live in `.agents/rules/` and `AGENTS.md`:
1. **Secret & Data Hygiene (`.agents/rules/00-core-invariants.md`):** Secrets stay strictly in gitignored `.env` (`value: null` on `GET /api/setup/env`). Never store tokens in SQLite or commit `.env`, `data/*.db`, `data/*.json`, `data/*.md`, `data/owa-profile/`, `data/service.pid`, or `data/service.log`.
2. **Strictly Read-Only External Connectors:** Never mutate remote Jira issues, Bitbucket PRs, or Outlook messages.
3. **Deterministic Priority Before LLM Synthesis (`shared/scoring.ts`):** Always compute deterministic scores before any AI step (`OmniRoute` / `OpenAI`). AI must never drop or reorder `must_act_today` items.
4. **Traceable Citations:** Every action in JSON, Markdown, CLI, and UI cites its canonical ID (`WFM-1234`, `PR #842`) and deep link URL.
5. **Anti-Slop UI Craft (`.agents/rules/02-taste-anti-slop.md`):** Tactile Swiss-Japanese utilitarian layout, `1px` borders, `IBM Plex Sans` + `IBM Plex Mono` (`tabular-nums`), keyboard-first (`j`/`k`, `x`, `s`, `/`, `r`, `a`, `t`, `1`–`6`, `Escape`), zero purple gradients or stubbed buttons.

---

## 3. Architecture & Key Files
- **`shared/`**
  - `shared/types.ts` — Zod schemas (`WorkItem`, `SourceEvent`, `WorkCluster`, `TodayBrief`, `ConnectorConfig`, `EnvSetupState`, `AiStatus`, `ClusterTriageBrief`, `AiAskResponse`, `JiraLinkedIssue`).
  - `shared/canonical.ts` — `jira:<KEY>`, `bb:<repo>#<id>`, Jira key extraction (`[A-Z]{2,10}-\d+`), 15-min dedup fingerprints.
  - `shared/jira-meta.ts` — `classifyJiraIssueType` (`bug`, `feature`, `story`, `subtask`, `task`, `epic`, `spike`) and `extractPlainJiraText` (Jira DC string + Cloud ADF).
  - `shared/scoring.ts` — Pure deterministic scorer (`+100` failed build/needs work, `+90` blocker/due today, `+80` unapproved review >4h, `+70` `@mention` <=24h, `+60` active sprint, `+30` waiting/approved, `-50` snooze, `-1000` done) + top-5 `must_act_today` cap + `issue_type` / `is_subtask` cluster enrichment.
- **`server/`**
  - `server/db/database.ts` — Native `node:sqlite` (`DatabaseSync`) repository (`work_clusters`, `work_items`, `source_events`, `sync_state`, `app_settings`, `ai_usage_log`).
  - `server/config/env-manager.ts` — Allowlisted write-only `.env` reader/writer.
  - `server/connectors/jira.ts`, `bitbucket.ts`, `outlook.ts`, `outlook-parser.ts`, `owa-session.ts`, `probe.ts`, `sync-service.ts`, `mock-fixtures.ts`.
  - `server/ai/omniroute.ts` — OmniRoute `/v1` client (`probeOmniRoute`, `chatCompleteJson`, `generateClusterTriageBrief`, `askAboutWorkGraph`).
  - `server/brief/synthesizer.ts`, `server/brief/generator.ts` — Brief builder + `data/today_brief.json` & `data/today_brief.md`.
  - `server/app.ts` & `server/index.ts` — Hono API + static `dist/` serving (`--serve-ui` on port `4810`, dev API on `4811`).
  - `server/cli/sync.ts`, `server/cli/brief.ts` — Headless CLI commands.
- **`src/`**
  - `src/App.tsx`, `src/store/useBriefStore.ts`, `src/hooks/useKeyboardNav.ts`, `src/lib/api.ts`, `src/lib/themes.ts`.
  - `src/components/`: `HeaderStrip.tsx`, `SegmentedTabs.tsx`, `ExecutionQueue.tsx` (rendered only on `today_focus` tab), `ClusterList.tsx`, `ClusterInspector.tsx` (rich Jira spec grid, parent/sub-tasks, collapsible description), `IssueTypeBadge.tsx`, `ConnectorSlideOver.tsx`, `SetupKeysPage.tsx` (Tab `6`), `AskAiDrawer.tsx`, `ThemeSwitcher.tsx`.
  - `public/favicon.svg` & `index.html` — Signal Vermilion (`#D9481E`) favicon + zero-FOUC theme script.
- **`scripts/`** (Always-On Windows Background Service & Mechanical Harness)
  - `scripts/harness-check.mjs` — Deterministic static invariant harness (`LAYER_BOUNDARY`, `READ_ONLY_CONNECTOR`, `DETERMINISTIC_SCORING`, `ANTI_SLOP_UI`, `NO_PERMISSION_SLIPS`, `SECRET_HYGIENE`), part of `npm run check`.
  - `scripts/supervisor.mjs`, `scripts/start-hidden.vbs`, `scripts/service-install.ps1`, `scripts/service-status.ps1`, `scripts/service-uninstall.ps1`.
- **Tests (`tests/` — 8 suites, 32 tests):**
  - `canonical.test.ts`, `outlook-parser.test.ts`, `scoring.test.ts`, `enterprise-connectors.test.ts`, `setup-env.test.ts`, `owa-session.test.ts`, `omniroute.test.ts`, `sync-and-api.test.ts`.

---

## 4. Current Runtime & Deployment State
- **Always-On Background Daemon:** Running permanently on **`http://localhost:4810`** (single-process Hono serving `dist/` + `/api/*`, auto-syncing every `15` minutes, auto-starting at Windows logon via Startup shortcut `TodayBrief.lnk`).
  - Commands: `npm run service:status`, `npm run service:restart`, `npm run service:uninstall`.
  - After any frontend/backend edit, run `npm run service:restart` (`BypassSandbox: true` in Antigravity) to rebuild `dist/` and restart the detached WMI daemon.
- **Live Data State:** Mock data has been wiped; `TODAYBRIEF_MODE=live` is active in `data/todaybrief.db` with `jira.schwarz` and `bitbucket.mgm-tp.com` syncing live.
- **Themes & Appearance:** 13 themes (`System`, 5 Light: `Swiss Paper`, `macOS Daylight`, `Catppuccin Latte`, `Solarized Light`, `Kyoto Matcha`; 7 Dark: `Graphite Dark`, `Arctic Slate (Nord)`, `Catppuccin Mocha`, `Tokyo Night`, `Gruvbox Dark`, `GitHub Dark`, `Rosé Pine`) + customizable Accent Color override & Density (`Compact` / `Comfortable`) via header switcher or `t` key.
- **Last Verified Checks:**
  - `npm run check` (`harness` + `typecheck` + `test` + `build`): `9` files / `42` tests passed (`0`)
  - `npm run sync`: `21` Jira issues (`jira.schwarz`), `3` Bitbucket PRs (`bitbucket.mgm-tp.com`)
  - `http://localhost:4810/api/health` & `/api/brief`: `HTTP 200` (with `issue_type` & `is_subtask` populated)

---

## 5. Windows & Node 24 Pitfalls Already Solved
- **Node 24 `node:sqlite`:** Returns null-prototype rows (`Object.create(null)`). Always wrap via `toPlainRow()` before Zod/Vitest comparisons.
- **File Watcher `EBUSY`:** `vite.config.ts` ignores `**/data/**` and `**/.agents/**`; `tsx watch` uses `--exclude data/**` so Chromium locks in `data/owa-profile/` never crash `npm run dev`.
- **Detached Daemon:** `service-install.ps1` uses `Win32_Process.Create` (WMI) so the background server survives after the terminal command exits.
- **Event Dedup:** `insertSourceEventDedup` checks `WHERE fingerprint = ? OR id = ?` with `INSERT OR IGNORE` to prevent `UNIQUE constraint failed: source_events.id` across 15-minute windows.
- **Sandbox Note:** On this machine, PowerShell sandbox throws `UnauthorizedAccessException` (`InitializeDefaultDrives`) or blocks binding port `4810`; use `BypassSandbox: true` for `service:restart` / `service:status` commands.

---

## 6. Pending / Optional User Actions
1. **Outlook OWA Session:** If `outlook` shows `0` signals, open `http://localhost:4810` → **Setup & Keys (`6`)** → click **Open OWA Sign-In Window** (or **Copy 1-Click Tab Scanner** on an already-open `webmail.mgm-tp.com` tab).
2. **OmniRoute Live Check:** Ensure OmniRoute is running on `http://localhost:20128`, then click **Test OmniRoute** in **Setup & Keys (`6`)** and try **AI Polish** / **AI Triage** / **Ask AI (`a`)**.
