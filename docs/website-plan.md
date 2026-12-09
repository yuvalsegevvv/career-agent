# Career Agent website – plan (agreed 2026-12-05)

## Decisions (with the user)
- **Stack:** React + TypeScript (Vite) UI + small Node/TypeScript API, one container. Chosen partly because
  TypeScript (5 companies, ease 5) and React (3 companies) are top missing skills in the collected jobs.
- **Access:** this PC only – `127.0.0.1:3000`, no login. A phone/login + tunnel can be added later.
- **Who codes:** Claude builds page by page; the user reviews and tests each milestone before the next.
- **V1 scope:** core pages (This week, Skills, Practice, Status, Plan history) + Jobs browser + Add a job by hand
  + Resume upload. Not in v1: job application tracker, Discord bot.

## Architecture
```
browser ──► web (Node/TS: Fastify API + built React app)  ──► postgres (career DB)   reads + simple edits
                                     └──────────────────────► n8n webhooks           anything that runs automation / AI
```
- New compose service `web`, built from `web/Dockerfile` (multi-stage: build client → Node runtime serves
  `/api/*` and the static app). Port `127.0.0.1:3000:3000`. Connects to `postgres:5432` with the existing
  `.env` credentials; calls n8n at `http://n8n:5678/webhook/...` (container network only).
- Mounts `./files:/files` (resume upload) – same folder n8n sees as `/files`.
- **Direct DB** for reads and simple edits: skill status (sets `career.source = 'website'` so `skill_events`
  records it), practice item status, quest/reading progress.
- **n8n webhooks** for automation: add job (fetch public ATS link), "run now" for AI workflows, regenerate plan.
  The website never calls Claude itself → the AI backlog rules stay the same (usage limit = work waits).
- Code layout: `web/server` (Fastify, `pg`, zod validation), `web/client` (Vite, React, React Router,
  TanStack Query, plain CSS). Shared API types in `web/shared`. Typecheck + a few API tests (Vitest).

## Pages
| Page | Content | Writes |
|---|---|---|
| **This week** (home) | 3 top skills + weekly goals, quest (summary, deliverable, AI angle, steps, acceptance criteria), reading list with link status | tick steps / criteria / readings; "Regenerate plan" (webhook) |
| **Skills** | `skill_priorities` table: score, demand, ease (+note), gap/kind, AI relevance, status; filters; all skills incl. non-candidates | status dropdown |
| **Skill detail** | jobs asking for it (required / nice), resume evidence, ease note, status history (`skill_events`) | status |
| **Practice** | `skill_practice` items (practice / improve) | open → in_progress → done / dismissed |
| **Jobs** | relevant jobs first (`relevant_jobs`), AI reason, years, skills, link back to source; toggle all dev jobs | – |
| **Add job** | paste text (+ optional link) or a public ATS link | inserts via n8n webhook |
| **Resume** | current resume profile + skills; upload new PDF | file to `/files`, old one → `/files/archive/` |
| **Status** | `ai_backlog`, last run of each workflow (`automation_runs`), usage-limit banner, "run now" per AI task | webhook |
| **History** | past weekly plans + completion % | – |

## Add a job by hand – ToS rule
- Link from Greenhouse / Lever / Ashby / SmartRecruiters → n8n fetches it through the **public job-board API**.
- Link from LinkedIn / Indeed / Drushim / AllJobs / Facebook (or unknown site) → **never fetched**; the user must
  paste the text, the link is stored only as `source_url`.
- Stored as `jobs.source = 'manual'`, `external_id` = hash of URL or text (dedupe). Screening + skill extraction
  are picked up right away: the website starts the AI steps (pipeline webhook `career/run/ai-chain`).

## DB changes (`sql/006_website.sql`)
- `plan_progress (plan_id, item_type step|criterion|reading, idx, done_at)` – PK (plan_id, item_type, idx).
- View `plan_completion` (per plan: done / total).
- `skill_practice.updated_at` set on status change (trigger).
- Manual job source row in `job_sources` if needed.

## n8n changes
- Webhook `POST /webhook/career/add-job` (new workflow): validate, fetch ATS JSON or take pasted text, insert job.
- Webhook trigger `POST /webhook/career/run/<task>` added to screening / job skills / resume / ease / plan
  workflows (same path as the pipeline call; the plan webhook counts as "manual" → regenerate).

## Milestones (user reviews after each)
1. ✅ **Skeleton** (done 2026-12-05): `web/` project, Dockerfile, compose service, DB connection, Status page (read-only).
2. ✅ **This week + History** (done 2026-12-05): plan view, progress ticks (006), plan history.
3. ✅ **Skills, Skill detail, Practice** (done 2026-12-06): ranking table, status changes, history.
4. ✅ **Jobs + Add job** (done 2026-12-06): jobs browser, add-job webhook workflow (n8n only fetches; the website inserts).
5. ✅ **Resume + run-now + regenerate** (done 2026-12-06): Resume page with PDF upload (old file → `files/archive/`),
   "Run now" per AI workflow on the Status page (refused when nothing waits / around a scheduled run / already running),
   "Process now" on Resume, "Regenerate plan" on This week (confirm dialog).
6. ✅ **Polish** (done 2026-12-06): readable errors, error boundary, tab titles, not-found page; hourly n8n schedules
   replaced by the Career pipeline (Sun–Thu 10:30 & 16:00) + website-triggered AI steps.
