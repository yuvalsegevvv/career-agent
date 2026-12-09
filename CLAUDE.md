# Career Agent – project context for Claude Code

## Goal
A personal system that:
1. Collects software/coding job posts **only through ToS-compliant sources**:
   public ATS job-board APIs (Greenhouse, Lever, Ashby – keyless JSON), HN "Who's Hiring",
   and manual input (user pastes a link or the job text). No scraping of LinkedIn/Indeed etc.
2. Reads the user's resume (stored in `./files/`, mounted in n8n as `/files`).
3. **Skill extraction** – summarizes the most requested skills across collected jobs.
4. **Skill analyzer** – compares resume vs. job demand; finds missing skills that are most
   in demand AND easiest to improve given the user's background; builds recommendations
   (learn / practice / improve).
5. **Knowledge base** – every identified skill is stored with a progression status.
   Statuses for NEW skills: `up_to_learn`, `learning`, `done_learning`, `postponed`,
   `rejected`, `already_known`. (Practice/improve items are tracked separately, not with these statuses.)
6. **Weekly plan** – top 3 skills of the week, ONE very active hands-on quest per week,
   plus extra weekly reading materials (reading only, not practice).
7. **Prioritize skills relevant to AI-assisted coding workflows** over manual-coding skills
   (e.g. agentic coding tools, prompt/spec writing, LLM evals, MCP/tool integration, RAG,
   reviewing AI-generated code). Suggested ranking:
   demand_frequency × gap_size × ease_for_user × (1 + ai_workflow_relevance[0–3]).

## Hard constraints (decided with the user)
- **No paid services except the user's Claude Pro subscription.** Everything else free / self-hosted.
- **No Anthropic API key.** LLM calls go through **`claude -p` (Claude Code headless)** on the
  Pro subscription, invoked from n8n's Execute Command node. Batch work (e.g. all new jobs in
  one call) to save Pro usage limits. Do NOT configure n8n's built-in AI Assistant (needs a paid API key).
- An automation tool must be used for at least part of the flow → **n8n self-hosted**. Writing code is optional.
- User is experienced with **Make**, new to n8n – explain n8n concepts in Make terms when useful.

## Stack (decided)
- **n8n** (self-hosted, Docker Desktop on Windows, image `docker.n8n.io/n8nio/n8n:latest`) – http://localhost:5678
- **PostgreSQL 16** in the same compose:
  - DB `n8n` = n8n internal data
  - DB `career` = project data (created by `init-career-db.sql` on first start)
  - From Windows: `localhost:5433`; from n8n container: host `postgres`, port `5432`
  - Credentials in `.env` (POSTGRES_USER / POSTGRES_PASSWORD) – **never print or commit `.env`**
- `NODES_EXCLUDE="[]"` already set (re-enables Execute Command, off by default since n8n 2.0)
- `N8N_RESTRICT_FILE_ACCESS_TO=/files` – file nodes only see `./files` (host) = `/files` (container)
- Timezone Asia/Jerusalem. Ports bound to 127.0.0.1 only.
- **User interface (decided 2026-12-05): our own website** on top of the existing services (n8n + Postgres).
  A Discord bot may be added later as a second interface, only after everything else is done.
  The website itself is not built yet – plan it with the user before starting.

## Files in this folder
- `docker-compose.yml` – postgres + n8n + web + backup (daily dumps into `backups/`, git-ignored)
- `.env` – secrets (do not read out / share)
- `init-career-db.sql` – creates `career` DB (runs only on first start of an empty volume)
- `files/` – shared with n8n as `/files` (resume goes here; `files/.ai/` = temp prompt files)
- `prompts/` – LLM prompts + JSON schemas, mounted read-only in n8n as `/prompts`
- `sql/` – idempotent schema/seed scripts for the `career` DB (run in order)
- `workflows/` – exported n8n workflow JSON (source of truth is n8n; re-export after changes: `node tools/export-workflows.js`)
- `blueprint/` – whole automation in one importable n8n JSON + generated overview (`node tools/export-workflows.js && node tools/build-blueprint.js`; refuses to write if a secret is found). Rebuild after workflow changes. Also `node tools/build-workflow-docs.js` → `docs/career-agent-workflows.pdf` (every workflow: canvas drawn from the JSON + step explanations from the canvas notes; PDF via headless Edge).
- `README.md` – public setup guide (repo is meant for GitHub: others review / install it). Keep it in sync with features.
- `setup.ps1` / `setup.sh` + `tools/setup/` – install/update: compose up --build, `sql/*.sql` in order (`apply-sql.sh` in
  postgres, `./sql` mounted at `/sql`), credential + workflow import via n8n CLI keeping ids, publish active ones
  (called before callers), restart n8n (`n8n-import.sh` in n8n, `./workflows` at `/workflows`). Safe to re-run.
- `tools/` – `export-workflows.js`, `describe-workflows.js` (canvas notes: overview + coloured sections + node notes;
  add new workflows to its CFG), `check-code-nodes.js`; `tools/history/` = old build scripts (reference, don't run).
- `.env.example` – template; `.gitignore` excludes `.env`, `files/*` (resume!), node_modules, dist. `.gitattributes` forces LF.

## Status (updated 2026-12-07)
- [x] Docker Desktop installed, stack running, n8n owner account created
- [x] Test workflow OK: Manual Trigger → HTTP GET https://boards-api.greenhouse.io/v1/boards/stripe/jobs
- [x] Custom image `career-n8n:3.4.2` (Dockerfile.n8n = n8n 3.4.2 + Claude Code CLI 2.1.334), volume `claude_config` → /home/node/.claude
- [x] Claude logged in (Pro) inside the container; n8n API key in `.env` as `N8N_API_KEY` (API: http://localhost:5678/api/v1, header `X-N8N-API-KEY`)
- [x] Test workflow `workflows/test-claude-p.json` (id qDeqHKSSkw8HRYLd): Manual Trigger / Webhook GET `/webhook/claude-test` →
      Execute Command `claude -p ... --output-format json` → Code parses stdout. Verified OK (~7.5 s per call). Kept inactive.
      The public API can't run a workflow directly, so to test from scripts: activate → call the webhook → deactivate.
- [x] Job intake (2026-12-02): tables `job_sources`, `jobs` (`sql/001_jobs.sql`); n8n credential
      "Postgres – career DB" (id rcgjFnuTerT36c55); workflow `workflows/job-intake-weekly.json`
      (id 3DtG5rP2K7tA7L8e, ACTIVE): weekly slot **Thursday 16:00** (last Israeli workday), keeps only posts from the
      **last 168h**, read-only public APIs only, **no AI** (AI screening is a separate workflow). First run: 12 jobs.
- Resume is the one PDF in `files/` (= `/files/*.pdf` in n8n). Processed (see skills below).
- [x] Missed-run fix (2026-12-05): Thu 2026-12-03 16:00 was missed (PC/Docker off). Intake now triggers **hourly** and a
      gate runs it only if the latest Thursday-16:00 slot has no `success` row in `automation_runs` (retry ≤ every 6h).
      Window = since the last successful run (min 168h, max 30 days), so a missed week leaves no gap.
- [x] **AI backlog design (user requirement 2026-12-05): if Pro usage runs out, AI work must wait, not get lost.**
      Pattern for EVERY AI task: work is "pending" until its result row exists (e.g. job without `job_screening` row);
      an hourly workflow takes the pending batch → one `claude -p` call → on any failure (usage limit, not logged in,
      bad JSON) writes nothing but a `failed` row in `automation_runs` (error text, `limit_hit`), so the batch is retried
      next hour. No pending work → no Claude call (no usage). Tables/views: `sql/003_ai_backlog.sql`
      (`automation_runs`, `job_screening`, views `relevant_jobs`, `ai_backlog`).
- [x] Workflow `workflows/ai-job-screening.json` (id aNdo8YyWTap1asdO, ACTIVE): hourly at :10, backlog LIMIT 40,
      prompt written to `/files/.ai/` (host `files/files/.ai`, temp, deleted after), prompts mounted read-only at `/prompts`.
      Tested: failure path (not logged in → logged, 13 stay pending), success (13 screened, 6 relevant, 16 s).
- [x] AI relevance filter tested (2026-12-05). Prompt: `prompts/job-filter.system.md`,
      schema: `prompts/job-filter.schema.json`. Call (inside container, prompt on stdin, one batch for all jobs):
      `claude -p --model haiku --effort low --output-format json --no-session-persistence --tools "" --system-prompt "$(cat system.md)" --json-schema "$(cat schema.json)"`
      → result in `.structured_output.results[]`. Test: 33 jobs (30-day window), reference = Opus 5.5 high.
      Haiku 5.5 low = medium: both 32/33 agree with Opus, 100% repeat-consistent, only diff = 1 borderline job
      ("few years" with no number). Low: ~25–30 s, ~5–6k output tokens; medium: ~30 s, ~7–8k. **Decision: Haiku low.**
      6 of 33 relevant – most Israeli ATS posts ask 3+ years.
- [x] Skills (2026-12-05): `sql/004_skills.sql` – `skills` (status, ai_workflow_relevance 0–3, unique lower(name)),
      `skill_events` (status history via trigger), `job_skills`, `resume`, `resume_skills`, `ai_results` (raw AI output),
      `apply_ai_results()` (applies unapplied ai_results; a bad row gets `apply_error` and its work stays pending),
      views `skill_demand` (companies_all / companies_relevant / jobs_* / resume_level), `ai_backlog` (screening + skills).
      Prompts: `prompts/skills-common.md` (naming rules + relevance scale, appended to both),
      `resume-skills.*`, `job-skills.*`. KNOWN SKILLS list is sent in every prompt so names stay canonical.
- [x] Workflow `workflows/ai-resume-skills.json` (id ukyhRn9f9R994xfq, ACTIVE, hourly :20): reads `/files/*.pdf`,
      text hash → only a new/changed resume calls Claude. First run: 28 skills, 0 yrs paid experience (BSc 2024).
      Resume skills → status `already_known` (only overrides `up_to_learn`, never a user-set status).
- [x] Workflow `workflows/ai-job-skills.json` (id PMvwSb6DxUhVHUwh, ACTIVE, hourly :30): backlog = screened jobs with
      role_type <> non_dev and `processed_at IS NULL`, 12 per batch. First runs: 21 jobs, 265 links, 153 skills.
      Extracts from ALL developer jobs (not only relevant) for a broader demand signal; `companies_relevant` keeps the
      junior view. Rank by companies, not jobs (Canonical = 9 of 21 jobs, skews job counts).
- **Schedule (changed 2026-12-06, user request: no hourly runs).** The hourly triggers described in the entries above are
  GONE. One workflow `workflows/career-pipeline.json` (id E01o2O7FK8tSzK3a, ACTIVE) runs **Sun–Thu 10:30 & 16:00**
  (when HR posts jobs): job intake (scan) → resume skills → jobs from alert emails → job screening → job skills → skill ease → weekly plan (gate),
  each via an Execute Workflow node (wait, run once, continue on error, always output). Sub-workflows have a
  "Called by pipeline" (Execute Workflow Trigger) node instead of a schedule; intake runs on every call (window = since last
  success, min 168h, so a missed slot leaves no gap; Remotive allows 4 req/day → 2 scans/day is fine).
  Weekly plan keeps its own **Friday 08:00** schedule; if missed, the next pipeline run makes it (its gate is unchanged) and
  it ends in a "Not due – nothing to do" node so the pipeline continues. Pipeline logs `automation_runs` task
  `pipeline` started/success (`details.scan`). Webhook `POST /webhook/career/run/ai-chain` = same chain without the
  scan (used by the website after "Add a job" and a resume upload, and by "Run AI steps now"); responds when finished.
  Steps still call Claude only when they have waiting work; failed work waits for the next run.
- [x] Apply refactor (2026-12-05): `apply_ai_results()` dispatches each `ai_results` row to `apply_<task>(payload jsonb)`
      (task name must match `^[a-z_]+$`; unknown task → apply_error). New AI task = new `apply_<task>` function.
      004 drops `skill_demand` CASCADE → after re-running 004 always re-run 005.
- [x] Skill analyzer (2026-12-05, `sql/005_analyzer_plan.sql`): `skill_assessment` (ease 1–5 per skill vs. the current
      resume, redone when the resume changes), views `current_resume`, `skill_candidates` (asked by ≥1 company, not strong
      on resume, status not rejected/postponed/done_learning), `skill_priorities`:
      score = demand × gap × ease/5 × (1 + ai_workflow_relevance); demand = companies_all + companies_relevant (normalized),
      gap: not on resume 1.0 / basic 0.6 / working 0.3; kind learn / improve / practice; ×0.3 if in the last 2 plans and not
      `learning`. `skill_practice` = practice/improve items (open/in_progress/done/dismissed), created when a plan picks them.
      Workflow `workflows/ai-skill-ease.json` (id fSUhhG7GEbvXMZhw, ACTIVE, hourly :40, Haiku low, ≤150 skills/batch):
      first run 143 skills in 40 s. Prompt `prompts/skill-ease.*`.
- [x] Weekly plan (2026-12-05): `weekly_plans` (week_start = Sunday, unique), `weekly_plan_skills`, view `weekly_plan_slot`
      (slot **Friday 08:00** Asia/Jerusalem — default chosen by Claude, user may change), `ai_backlog` now also has
      skill_ease + weekly_plan. Workflow `workflows/ai-weekly-plan.json` (id orjGLRYOscOslVcL, ACTIVE, hourly :50):
      gate = plan for this week missing AND Thursday intake succeeded AND rest of AI backlog empty (either waived 24h after
      the slot) AND no failed try in last 3h; manual run = regenerate (overwrites the week). Input = top 10 of
      `skill_priorities` + resume + last 2 plans. `apply_weekly_plan` rejects skills outside the candidates.
      Reading URLs are checked after the call by `prompts/check-reading-urls.js` (404/410/DNS dropped, 403 kept unverified).
      Model test (same input): Haiku low 21 s / 4.4k tokens vs **Sonnet medium 14 s / 2k tokens, better-tied quest → chosen**
      (once a week, usage negligible). Prompt states the budget: no paid LLM API, quests use `claude -p` or local models.
      First plan (week 2026-12-06): AI agents, Docker, LLM evals; quest "Bug Detective: a Dockerized MCP agent with an eval scoreboard".
- [x] Status updates: done by the website (milestone 3), see below.

## Job intake – decisions (2026-12-02)
- ToS check: Drushim (explicit ban on automated collection), AllJobs (no copying, personal use only), Indeed,
  LinkedIn (8.2 bans scraping/bots), Facebook (Meta needs written permission; Groups API dead since Apr 2024)
  → **never scrape them**. Only allowed route = their job-alert emails (IMAP) or manual paste.
  Both built since: manual paste (website milestone 4), alert emails (2026-12-07, see "Job-alert emails" below).
- Sources used: Greenhouse/Lever/Ashby/SmartRecruiters boards of Israeli companies + Himalayas (country=Israel),
  Jobicy, Remotive (max 4 req/day, link back), RemoteOK (link back), HN "Who is hiring" via Algolia.
  Keep `source_url` as the link back (attribution required by remote boards). Add companies = INSERT into `job_sources`
  (`sql/002_more_sources.sql`). 39 company boards + 8 remote-board URLs active (2026-12-02). Probed ~190 slugs;
  no public board for e.g. Wix, monday, Fiverr(0 IL), Check Point, CyberArk, Playtika (Comeet/Workday/own sites).
  Typical week: most recent IL software posts are Senior/Staff/Lead → filtered out; expect only a handful of rows/week.
- Comeet (used by many Israeli companies, e.g. monday.com) needs a per-company token → not used.
- Filters (Code nodes, no AI): software-role title; drop senior/staff/lead/manager/... and student/intern;
  Israel location or remote that is explicitly open (worldwide/anywhere/EMEA/Israel). Israeli titles rarely say
  "junior", so most rows are `seniority_hint='unspecified'` → classify later with `claude -p` (years of experience).
- Dedupe: UNIQUE(source, external_id) + Postgres insert "Skip on Conflict".
- Test a workflow from the CLI (the public API can't execute):
  `docker exec -e N8N_RUNNERS_BROKER_PORT=5690 files-n8n-1 n8n execute --id=<id>` (5690 avoids the main instance's 5679).
- [ ] UI layer: own website – **plan agreed 2026-12-05, see `docs/website-plan.md`** (React + TypeScript + Node/TS API,
      container `web` on 127.0.0.1:3000, no login, Claude builds / user reviews per milestone).
- [x] Website milestone 1 (2026-12-05): `web/` = one npm package (Fastify 5 + pg API in `server/src`, Vite 8 + React 19 +
      React Router 8 + TanStack Query in `client/src`, shared types in `shared/`, plain CSS, TypeScript 7, Vitest).
      Compose service `web` (image `career-web:dev`, http://localhost:3000). API: `/api/health`, `/api/status`.
      Status page live; other pages are placeholders. The task list on the Status page (`server/src/status.ts` TASKS)
      must match the n8n schedule.
      Rebuild after code changes: `docker compose build web && docker compose up -d web`.
      Dev mode (hot reload): in `web/` run `npm run dev:server` (API :3001, DB via localhost:5433 + ../.env) and
      `npm run dev:client` (http://localhost:5173). Checks: `npm run typecheck`, `npm test`.
- [x] Website milestone 2 (2026-12-05): This week page (`/`) + History (`/history`, `/history/:id`), quest steps /
      acceptance criteria / readings tickable. `sql/006_website.sql`: `plan_progress` (plan_id, item_type, idx = position
      in the plan's JSON list), trigger clears progress when a plan is regenerated, view `plan_completion`, trigger keeping
      `skill_practice.updated_at`. API: `GET /api/plans/current` (this week's plan, or the latest older one while pending,
      `isCurrent=false`), `GET /api/plans`, `GET /api/plans/:id`, `PUT /api/plans/:id/progress {itemType, idx, done}`.
      Server: zod validation → 400; `setErrorHandler` must stay BEFORE `app.register(...)` (plugins copy it).
- [x] Website milestone 3 (2026-12-06): Skills (`/skills`: ranked / all, search, category, status chips, sortable,
      filters kept in the URL), Skill detail (`/skills/:id`: stats, jobs asking, plans, status history, practice),
      Practice (`/practice`: active items, suggestions = top improve/practice candidates, finished). Status dropdown also
      on the This week skill cards. API: `GET /api/skills`, `GET /api/skills/:id`, `PUT /api/skills/:id/status`
      (runs in a transaction with `career.source='website'` → `skill_events.source = 'website'`), `GET /api/practice`,
      `POST /api/practice {skillId, kind}` (409 if an active item exists), `PUT /api/practice/:id {status}`.
      Status changes take effect in the next plan (e.g. `learning` lifts the ×0.3 recent-plan penalty).
      Covers the old to-do "Workflows: status updates (via the website)" – done directly in Postgres, no n8n needed.
- [x] Website milestone 4 (2026-12-06): Jobs (`/jobs`: Relevant / All developer / Everything / Waiting for AI, search),
      Job detail (`/jobs/:id`: screening, skills with ✓ if on resume, description), Add a job (`/jobs/new`).
      API: `GET /api/jobs`, `GET /api/jobs/:id`, `POST /api/jobs/manual {url?, company?, title?, location?, text?}`.
      Link rules in `web/shared/jobUrl.ts` (unit-tested, also used for live hints in the form): Greenhouse / Lever /
      Ashby / SmartRecruiters job links → fetched; company pages with `?gh_jid=` → fetched if the host matches a known
      Greenhouse board in `job_sources`; LinkedIn / Indeed / Drushim / AllJobs / Facebook and any other site → **never
      fetched**, text + company + title required (link kept as `source_url`).
      Fetched jobs use the intake's keys (`source` = ATS, `external_id` = ATS id, `raw.manual = true`) → no duplicates
      with the weekly intake; pasted jobs: `source = 'manual'`, `external_id` = `url:<link>` or `text:<sha256>`.
      n8n workflow `workflows/website-fetch-job.json` (id QhoisG2IWRngHGpM, ACTIVE): Webhook `POST /webhook/career/fetch-job`
      `{ats, board, jobId, region}` → builds the API URL only from validated parts → HTTP GET → normalize → responds
      `{ok, job}` / `{ok:false, error}`. It does not write to the DB; the website inserts. Web container reaches it at
      `N8N_WEBHOOK_BASE=http://n8n:5678/webhook`. After adding, the website starts the AI steps (ai-chain webhook).
      Note: Armis's SmartRecruiters board only has 2 placeholder postings from 2017 (intake gets nothing from it).
- [x] Website milestone 5 (2026-12-06): Resume page (`/resume`: profile, skills by level, files, PDF upload), Run-now
      buttons (Status page), "Process now" (Resume), "Regenerate plan" (This week, confirm dialog).
      Each AI workflow has a 2nd trigger "Webhook: run now (website)" = `POST /webhook/career/run/<task-with-dashes>`
      (job-screening, resume-skills, job-skills, skill-ease, weekly-plan), wired like "Run manually", responds when the
      **last node finishes** (so the open request = "running"); in the weekly plan it bypasses the gate (= regenerate).
      API: `POST /api/run/:task` (`server/src/run.ts`, guard `runBlockedReason`: 409 if nothing waits for
      screening/job skills/ease, -2..+15 min around a pipeline slot (Sun–Thu 10:30/16:00) or Fri 08:00 for the plan,
      a website run still going (in memory), or the pipeline running (`started` row < 30 min old without a later row)).
      `ai_chain` (Status row "Career pipeline", button "Run AI steps now") runs the AI steps without the scan.
      `/api/status` tasks have `triggeredAt` (while running) + `runNow {allowed, reason}`.
      `GET /api/resume`, `POST /api/resume` (multipart `file`, ≤5 MB, `.pdf` + `%PDF-` header, name sanitized; other
      top-level PDFs are moved to `files/archive/<timestamp> <name>` so `/files/*.pdf` holds exactly one resume; then
      starts the AI steps: resume → … → ease re-rates every skill). Web container: `FILES_DIR=/files` (dev default `../files`).
- [x] Website milestone 6 (2026-12-06): readable API errors (`ApiError`, server's `error` text, "can't reach the
      server" when Docker is down), no retries on 4xx, page crash → ErrorBoundary (menu keeps working), tab titles,
      Not-found page, Status table wraps at 800px. Source files use LF line endings (Python on Windows writes CRLF –
      edit with Node or the Edit tool).
- [x] Videos + learning log (2026-12-06, user decisions: **YouTube Data API v3** (free key, `YOUTUBE_API_KEY` in `.env`,
      passed to the n8n container), and **"still rotate"**: the ×0.3 recent-plan penalty stays for skills in the last 2
      plans, finished or not). `sql/007_learning_log.sql`: `learning_log` = ONLY items marked done (reading / video
      ticks, a quest when ALL steps or ALL criteria are ticked, practice set to done); kept in sync by triggers on
      `plan_progress` and `skill_practice` (untick → removed; items from before a plan regeneration stay logged).
      Weekly plan: input has `already_learned` (last 60 log rows); schema has 2–4 text readings + `video_searches`
      (2–3 queries, Claude never gives video URLs). After the call: `check-reading-urls.js | finish-plan.js <prompt file>`
      (`prompts/finish-plan.js`, tests: `node --test prompts/*.test.js`): drops learned URLs (same material = same host+path or
      same YouTube id), searches YouTube per query (search 100 units + videos 1 unit, ~300 units/week of 10,000 free),
      keeps 5–60 min non-live videos, best = log views + freshness + rank, appends them to `reading[]` as
      `{type:'video', channel, video_id, views, published}`. No key / API error → plan saved without videos (`video_note`).
      Website: This week shows "Reading" and "Watch" (thumbnails), ticks use the same `reading` idx; `GET /api/learned`
      (`?skillId=`), "Learned" lists on History and Skill pages.
- [x] Missed-run catch-up (2026-12-07, user: "run as soon as it's up again, never twice for several missed slots").
      Docker Desktop "start when you sign in" turned on (`%APPDATA%Dockersettings-store.json` AutoStart, backup
      `.bak-before-autostart`); containers are `restart: unless-stopped`. `sql/008_catch_up.sql` view `missed_runs`
      (last Sun–Thu 10:30/16:00 slot ≥3 min ago without a pipeline row with `details.scan=true` since → missed; also the
      weekly-plan gate as `plan_due`). Workflow `workflows/catch-up-check.json` (id KhokuMQmanoUnq6n, ACTIVE): triggers
      "n8n started" + every 10 min at :05/:15/…; DB only; missed pipeline → run it once (pipeline has a "Called by catch-up
      check" trigger, scan included), else plan due → run the plan; successful checks are NOT saved (execution setting).
      First real catch-up 2026-12-07 10:45 (10:30 slot missed): 12 posts, 4 screened, 19 new skills rated.
- [x] Discord reminders (2026-12-07): Discord **webhook** (no bot account), URL in `.env` `DISCORD_WEBHOOK_URL`
      (passed to n8n). Workflow `workflows/discord-reminders.json` (id DAeACvr3sb9G0cXI, ACTIVE): **Mon & Wed 10:00**;
      Monday only if done ≤ half of the checkpoints (quest steps + criteria + readings/videos), Wednesday if anything is
      open; "Run manually" = send if anything open. `sql/009_reminders.sql`: view `reminder_input` (this week's plan,
      week = Sunday-based, ticks, isodow), `reminder_missed` (today's Mon/Wed slot, 10:03–22:00, no success since; a
      failed send retries hourly) → catch-up check branch "Reminder missed?". Logic + message: `prompts/discord-remind.js`
      (tested), logged as `automation_runs` task `discord_reminder` (success with details.sent true/false, or failed).
      Status page row "Discord reminder". A full Discord bot (ticking from Discord) is still a "later" item.
- [x] GitHub-ready install (2026-12-07, user: "installable from the GitHub repo, README with setup plan + API keys";
      website stays localhost-only, it's the user's own tool, others only review). `git init` done, nothing committed yet.
      Host ports configurable (`N8N_PORT`/`WEB_PORT`/`DB_PORT`, defaults unchanged). Verified with a full fresh install in a
      separate compose project (scratch copy, ports 15678/13000/15433). Fresh-install fixes found that way: `files/.ai`
      missing (setup creates it), `missed_runs.pipeline_running` was NULL with no pipeline rows (now coalesced → the
      first scan starts right after setup), 005 drops `ai_backlog`/`skill_priorities` CASCADE (008 depends on them; setup
      re-runs everything in order). n8n CLI: `import:workflow --activeState=fromJson` is NOT allowed in regular mode →
      import, then `n8n publish:workflow --id=` per active workflow. Forgot n8n password: `n8n user-management:reset`.
- [x] Hot job alert (2026-12-07, user: "if screening finds a job whose relevance to my resume is unusually high, Discord
      notification so I apply in time"). No AI: `sql/010_hot_jobs.sql` view `job_resume_match` (weighted: required ×2,
      strong 1 / working 0.8 / basic 0.4 / missing 0), `hot_jobs_pending` = relevant + score ≥ 0.5 + ≥ 4 skills + fetched
      ≤ 14 days + not in `hot_job_alerts` (typical relevant ≈ 0.2; first hit: job 32, 0.68). Workflow
      `workflows/hot-job-alert.json` (id P38U8VFvIXYBCpAd, ACTIVE), run by the pipeline after "Run: job skills";
      `prompts/discord-hot-jobs.js` (tested; one message, @everyone, ≤ 5 embeds). Discord not configured → jobs marked
      `sent=false` (no flood later); Discord error → nothing marked, retried next run. Status row "Hot job alert".
- [x] Coding quest, no AI (2026-12-07, user: weekly quest split in two – keep the big varied AI-tools quest (most of the
      time) + a short ~50–100-line LeetCode-style part written WITHOUT AI, in a language "old-school" jobs need; the big
      quest uses it and the AI must never edit those lines – bugs are fixed by hand). `sql/011_coding_quest.sql`:
      `weekly_plans.coding_quest` jsonb, plan_progress item_type `coding` (= its acceptance criteria), learning_log kind
      `coding` (all criteria ticked; skill = the language), re-defined `apply_weekly_plan`, `plan_learning_items`,
      `plan_completion`, `reminder_input`, reset trigger; view `language_demand` (input `languages`). Schema field
      `coding_quest` (title, language, why_language, problem, function_signature, examples, constraints, concepts,
      file_name, target_lines, estimated_minutes, integration, acceptance_criteria). Prompt: one core technique, ≤ ~90-word
      statement; quest must use the module and protect it (`.claude/settings.json` deny Edit/Write + CLAUDE.md line).
      Website: "Coding quest – no AI" card (`codingQuest`, null for older plans). Reminder counts its criteria.
      Test call (not saved): TypeScript chosen (5 companies, not on resume), ~52 s. Workflow change script:
      `tools/history/coding-quest-wf.js`.
- [x] Plan content normalized (2026-12-07, user: "schema done properly rather than inserting a single JSON").
      `sql/012_plan_items.sql` REPLACES the plan JSON columns and `plan_progress` described in the 005/006/007/009/011
      entries above (those files were trimmed; nothing was published yet, setup re-runs all files in order):
      `weekly_plans` (week_start, candidates = input snapshot, model), `weekly_plan_skills` (+ why, weekly_goal),
      `plan_quests` (kind project/coding, one real column per field, unique per plan+kind), `plan_quest_skills`,
      `plan_items` (step / criterion / example / constraint / concept / reading / video; position; skill_id FK; video
      fields; `done_at` = the tick; FK (quest_id, plan_id) → same plan; only step/criterion/reading/video tickable).
      `apply_weekly_plan` + `insert_plan_content` spread the AI answer (raw stays in ai_results); regenerating deletes
      and re-inserts the week's quests/items. Learning log: trigger on `plan_items.done_at` → `sync_plan_learning`
      (item_ref format unchanged). Views `plan_completion`, `reminder_input` (now `items[]` with grp/type/text/done).
      `resume.extracted_skills` dropped (duplicate of resume_skills; done in 004 with CASCADE – views re-created later).
      Website API: tick = `PUT /api/plans/:id/items/:itemId {done}`; `PlanDetail` lists carry `{id, text, done}`, camelCase
      quest fields, no `progress`. Weekly-plan input query reads the tables (`tools/history/plan-items-wf.js`).
      Kept as jsonb on purpose: `jobs.raw`, `ai_results.payload`, `automation_runs.details`, `learning_log.details`,
      `weekly_plans.candidates` (raw/log/snapshot data, never filtered on) and `resume.profile` (AI profile read whole).
- [x] Job-alert emails (2026-12-07, user: "add the connections to the problematic job websites"; sites = LinkedIn,
      Indeed, Drushim, AllJobs – Facebook has no alert emails; access = IMAP + app password; user: "not my real email –
      a mock mailbox used only for that"). Sites are never fetched (ToS); the user subscribes the DEDICATED mailbox to
      their job alerts. `.env` `ALERT_IMAP_USER` / `ALERT_IMAP_PASSWORD` (+ optional `_HOST` default imap.gmail.com,
      `_PORT` 993), passed by name to `n8n-import.sh` by setup → credential "Job-alert mailbox (IMAP)" (id ImapJobAlerts001)
      and the IMAP workflow is published only when they are set. `sql/013_job_alerts.sql`: `alert_emails` (message_id
      unique, site, raw html/text, `parsed_at` = backlog), `job_alert_emails`, `apply_alert_jobs` (validates site, id
      format, URL host on the site's domain; jobs `source` = site, `raw.via='email_alert'`, description = snippet),
      `ai_backlog` row `alert_jobs`, `add_alert_job_description()` (longer pasted text → description, deletes screening +
      job_skills so the job is processed again). Workflows: `workflows/job-alert-emails.json` (id FrUdJNcAIAn4Al7S,
      INACTIVE until the mailbox is configured): IMAP trigger INBOX (read-only, trackLastMessageId, catches up after
      downtime) → keep by sender domain → insert (skip on conflict) → log `alert_email`. `workflows/ai-alert-jobs.json`
      (id P0TepnLVXTKRTQYh, ACTIVE): pipeline step after resume skills, before screening, ≤ 15 emails/run,
      `node /prompts/alert-jobs.js run <file>`: the script extracts job links per site (decodes tracking redirects, never
      requests them; ids: LinkedIn `/jobs/view/<id>`, Indeed `jk` 16 hex, Drushim `/job/<id>`, AllJobs `JobID=`), Claude
      Haiku low only labels title/company/location per extracted link (invented links impossible), no links → no call.
      Built by `tools/history/job-alerts-wf.js`. Website: Jobs tag "<Site> alert", Job page "paste it here" link for
      alerts with short text → Add a job prefilled; `POST /api/jobs/manual` with an alert job's link + text = status
      `updated` (`shared/jobUrl.ts` `alertJobRef`). Status rows `alert_email`, `alert_jobs` (Run now = webhook
      `career/run/alert-jobs`). Tested with synthetic emails only (4 emails → 6 jobs, 12.5 s); **real alert formats not yet
      verified** – check `alert_emails.jobs_found` after the first real ones arrive and adjust `prompts/alert-jobs.js`.
      2026-12-08: dedicated Gmail connected (IMAP login OK, workflow active, no errors). User subscribes Indeed, Drushim,
      AllJobs; **LinkedIn skipped for now** (making the mock address LinkedIn's primary email would move all LinkedIn
      mail there; option discussed: forward non-alert mail via a Gmail filter + skip inbox).
- [x] Review fixes (2026-12-08, after the self-review in `docs/review-2026-12-08.md`; user picked these):
      **Scan survives a dead source**: job intake HN nodes continue on error (2 retries, 60 s), log details
      `failed_sources` + `hn` ok/failed (`tools/history/resilient-scan-wf.js`; tested with a broken HN host → 17 jobs saved).
      **Backups**: compose service `backup` (postgres:16-alpine, `tools/backup/backup.sh`): hourly check, dumps `career` +
      `n8n` (pg_dump -Fc) into `./backups/<YYYY-MM-DD_HHMM>/` when the newest is ≥ 24 h old (missed days → one backup when
      back), keeps 14 (`BACKUP_EVERY_HOURS` / `BACKUP_KEEP`), logs `automation_runs` task `backup`; `backups/` git-ignored;
      restore tested into a temp DB (same counts). Manual: `docker compose exec backup sh /backup/backup.sh now`.
      **Discord notices** (`sql/014_discord_notices.sql`, `prompts/discord-notify.js` + test, workflow
      `workflows/discord-notices.json` id tk1jeqSKecH3vQLh, ACTIVE, built by `tools/history/discord-notices-wf.js`):
      (1) new weekly plan posted right after it is saved (AI weekly plan → "Run: Discord notices" after Log: success;
      regenerated = "updated"; only the latest plan of the last 3 days), (2) failure alert when a task's last 3 finished
      runs failed (view `failure_streaks`, once per streak = runs after the last success; task `discord_notice` itself
      excluded). Table `discord_notices` (kind, ref unique). Catch-up check branch "Notice waiting?" (every 10 min) = retry
      + failure alerts. Discord not set → marked sent=false. First real post: plan of week 2026-12-06.
      Not covered: IMAP login errors (n8n trigger activation errors are not in automation_runs), poison batches (the
      failure alert at least reports them).
      **Skills knowledge base, Notion/Airtable feel** (user: no Notion/Airtable needed – website route – but the same feel):
      `sql/015_skill_notes.sql` (`skills.notes`, `notes_updated_at`), `PUT /api/skills/:id/notes`. Skills page: ▤ Table /
      ▥ Board (`?layout=board`; kanban by status, HTML5 drag-and-drop → status, folded columns in localStorage, default
      rejected + already_known), side peek (`?peek=<id>`, properties + notes, Esc closes), colored status pills / category
      tags, ease dots, ⚡ AI relevance, ✎ = has notes; Notes also on the skill page. Helpers `boardColumns`, `parseFolded`,
      `easeDots` (tested). Status page rows `discord_notice`, `backup`.
- [ ] Later (only after everything else): Discord bot as a 2nd interface (commands, ticking).

## `claude -p` from n8n (set up 2026-12-02)
The Execute Command node runs **inside the n8n container**, not on Windows.
- n8n is **3.4.2** (not 2.x). Base = Docker Hardened Images Alpine 3.24 (musl): **no apk**, no bash/curl/
  python/ripgrep; has node 26, npm 11, git, wget. Runs as user `node`. So the CLI is installed with
  `npm install -g --allow-scripts=@anthropic-ai/claude-code` (npm 11 blocks install scripts otherwise).
- `CLAUDE_CONFIG_DIR=/home/node/.claude` (named volume `claude_config`), `DISABLE_AUTOUPDATER=1`.
- Upgrade: bump versions in Dockerfile.n8n / compose `image:` tag → `docker compose build n8n && docker compose up -d`.
  docker.n8n.io sometimes rate-limits (429); `n8nio/n8n:<ver>` on Docker Hub is the identical image.
- Login (once): `docker compose exec -it n8n claude` → `/login` (Claude subscription) → `/exit`.
- No `N8N_ENCRYPTION_KEY` in `.env`: n8n auto-generated one in the `n8n_data` volume (`/home/node/.n8n/config`).
  Never delete that volume; consider copying the key into `.env` later.

## Data model (as built – `sql/001…015`, run in order)
- Jobs: `job_sources`, `jobs` (raw API payload in `raw`), `job_screening` (1:1), `hot_job_alerts`,
  `alert_emails` + `job_alert_emails` (job-alert email intake)
- Skills: `skills` (status, ai_workflow_relevance), `job_skills` (job ↔ skill, importance), `skill_events` (status history),
  `skill_assessment` (ease vs. current resume), `skill_practice`
- Resume: `resume` (file, text, `profile` jsonb), `resume_skills` (level, evidence)
- Plans: `weekly_plans`, `weekly_plan_skills`, `plan_quests`, `plan_quest_skills`, `plan_items` (ticks = `done_at`), `learning_log`
- Operations: `automation_runs`, `ai_results` (raw AI output → `apply_<task>()`), `discord_notices`; skills also have `notes`

## Ways of working
- Prefer creating/updating n8n workflows through the **n8n public API** (user creates an API key in
  n8n Settings → n8n API) instead of asking the user to click in the editor; export workflow JSON into
  a `workflows/` folder in this project so it's versioned.
- Before running `docker compose down -v` or anything that deletes volumes/data, ask the user.
