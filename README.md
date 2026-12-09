# Career Agent

A personal, self-hosted system that watches the job market for junior software roles, compares it with my resume and
tells me **what to learn next** – with a weekly plan, a hands-on project and reading/videos.

It is built for one person and runs only on that person's PC (everything listens on `127.0.0.1`). This repository is
here so others can **review** it, and run their own copy if they want.

## What it does

1. **Collects job posts** twice a workday (Sun–Thu 10:30 and 16:00, Israel time) from public, keyless sources only:
   Greenhouse / Lever / Ashby / SmartRecruiters boards of Israeli companies, remote boards (Himalayas, Jobicy, Remotive,
   RemoteOK) and Hacker News "Who is hiring" (a source that does not answer is skipped – the rest are still saved). No scraping of LinkedIn, Indeed, Drushim, AllJobs or Facebook – their terms
   forbid it. Instead, *(optional)* the **job-alert emails** those sites send (LinkedIn, Indeed, Drushim, AllJobs) are
   read from a mailbox made only for that. Jobs found elsewhere can be pasted on the website.
2. **Screens every job with AI** – developer role? years of experience asked? relevant for a junior in Israel / remote?
3. **Extracts the skills** each job asks for and the skills on the resume.
4. **Ranks the missing skills**: demand × gap × how easy it is for me × bonus for AI-assisted-coding skills
   (agentic coding tools, LLM evals, MCP, RAG, …).
5. **Makes a weekly plan** every Friday: top 3 skills, one hands-on quest done **with** AI coding tools (most of the
   week), a short **coding quest** written **by hand without AI** (a LeetCode-style function in a language job posts ask
   for – keeps manual coding sharp for interviews; the big quest uses it as a module the AI is not allowed to edit),
   and 2–4 readings plus YouTube videos.
6. **Tracks progress** on a website (tick steps, set skill status: learning / done / postponed …) and keeps a log of
   what was learned so plans don't repeat. The skills knowledge base works like a Notion / Airtable database: a
   **table** or a **board** (drag a skill to another status column), a side panel per skill and your own **notes**.
7. **Discord**: posts the **new weekly plan** as soon as it is made (top 3 skills, quests, readings, videos), reminds on
   Monday and Wednesday if the plan is not done, pings at once when a new job matches the resume unusually well
   (**hot job** – apply before it's gone), and warns when a step **failed 3 times in a row** (e.g. Claude logged out).
8. **Backs up** the database every day (keeps 14) into `backups/` – see [Backups](#backups).

## How it is built

| Part | What | Where |
|---|---|---|
| **n8n** (self-hosted, Docker) | All automation: schedules, job intake, AI steps, reminders | `workflows/*.json` |
| **Claude Code CLI** (`claude -p`) | The AI, called from n8n's Execute Command node on a **Claude Pro subscription** – no paid API key | `prompts/` (prompts + JSON schemas) |
| **PostgreSQL 16** | All data, views and the ranking logic | `sql/001…015` |
| **Website** (React + TypeScript, Fastify API) | The UI: this week's plan, history, skills, practice, jobs, resume, status | `web/` |

Every AI step works on a **backlog**: it only calls Claude when something is waiting (new jobs, changed resume, …),
sends the whole batch in **one** call, and if the call fails (e.g. usage limit) nothing is lost – the work stays
waiting for the next run. If the PC was off at a scheduled time, a catch-up check runs it once when it is back.

Cost: **$0** besides the Claude Pro subscription. Everything else is free (n8n community edition, Postgres, free
YouTube Data API quota, Discord webhook).

---

## Setup

### What you need

- **Docker Desktop** (Windows / macOS) or Docker Engine + Compose (Linux) – <https://www.docker.com/products/docker-desktop/>
- **Git**
- A **Claude Pro (or Max) subscription** – the AI runs through Claude Code with your subscription login
- ~4 GB free disk space. Node.js on the PC is **not** needed (everything runs in containers).

### Setup plan (about 15 minutes)

| # | Step | Command / where |
|---|---|---|
| 1 | Clone the repo | `git clone <repo-url> career-agent` then `cd career-agent` |
| 2 | Create `.env` from the template and set a database password | copy `.env.example` → `.env` (see [API keys and secrets](#api-keys-and-secrets)) |
| 3 | Run the setup script | Windows: `powershell -ExecutionPolicy Bypass -File .\setup.ps1` · macOS/Linux: `sh setup.sh` |
| 4 | Create your n8n account | <http://localhost:5678> → "Set up owner account" |
| 5 | Log in to Claude inside the n8n container | `docker compose exec -it n8n claude` → `/login` → choose your Claude subscription → `/exit` |
| 6 | Upload your resume (PDF) | <http://localhost:3000/resume> |
| 7 | *(optional)* Add YouTube / Discord keys, then `docker compose up -d n8n` | see below |
| 8 | *(optional)* Job-alert mailbox: put its login in `.env`, run the setup script again, subscribe it to the sites' job alerts | see [Job-alert mailbox](#job-alert-mailbox-linkedin--indeed--drushim--alljobs) |

What `setup.ps1` / `setup.sh` do (safe to run again, e.g. after `git pull`):

1. `docker compose up -d --build` – builds the n8n image with Claude Code inside, and the website image, then starts
   Postgres, n8n and the website.
2. Runs `sql/*.sql` in order on the `career` database (creates tables, views, functions, the list of job boards).
3. Creates the n8n credential **"Postgres – career DB"** from your `.env` values, imports all `workflows/*.json`
   (same ids, so the workflows that call each other stay linked) and turns the scheduled ones on. If `ALERT_IMAP_USER`
   and `ALERT_IMAP_PASSWORD` are set, it also creates the **"Job-alert mailbox (IMAP)"** credential and turns on the
   *Job alert emails* workflow.
4. Stops n8n during the import and starts it again afterwards, so the schedules begin cleanly.

The first job scan starts by itself within 10 minutes after setup (the catch-up check sees that no scan has ever run). Its
AI steps fail with "not logged in" until step 5 is done – that is fine, the jobs simply wait. After step 6 the
website starts the AI steps for your resume and the waiting jobs. To start them by hand later: website →
**Status** → *Run AI steps now* (AI only), or n8n → *Career pipeline* → *Execute workflow* (scan + AI).

| Address | What |
|---|---|
| <http://localhost:3000> | Website |
| <http://localhost:5678> | n8n editor (workflows, run history) |
| `localhost:5433` | Postgres (DBeaver / pgAdmin), user + password from `.env` |

All three are bound to `127.0.0.1` – reachable only from your own PC, not from your network.

**Looking at the data.** Connect DBeaver or pgAdmin to `localhost:5433`, database `career` (its ER diagram shows
every foreign key), or open a SQL prompt without installing anything:

```sh
docker compose exec postgres sh -c 'psql -U $POSTGRES_USER -d career'     # \dt tables, \dv views, \d plan_items, \q quit
```

The data is relational: jobs, skills, resume skills and weekly plans are tables linked by foreign keys. A plan
is one row in `weekly_plans` and its skills are rows in `weekly_plan_skills`. Its quests are rows in `plan_quests`,
and every step, criterion, reading and video is a row in `plan_items`; a tick is that row's `done_at`. JSON is used
only for raw or log data that is never queried field by field: the original API payload (`jobs.raw`), the raw AI
answers (`ai_results`), run details and the input snapshot of a plan.

### API keys and secrets

All secrets live in **`.env`** (created from `.env.example`). `.env` is in `.gitignore` – never commit it or paste it
anywhere. After changing `.env`, apply it with `docker compose up -d` (recreates the containers with the new values;
data is kept).

| Variable | Needed? | What it is / how to get it |
|---|---|---|
| `POSTGRES_USER`, `POSTGRES_PASSWORD` | **Required** | Any user name and a long random password that you choose. Set them **before the first setup** – Postgres reads them only when its data volume is created. |
| *Claude login* | **Required** | Not in `.env`. Step 5 above stores the login in the Docker volume `claude_config`. No Anthropic API key is used anywhere. |
| `YOUTUBE_API_KEY` | Optional | Free **YouTube Data API v3** key → weekly plans also suggest videos. Without it, plans have text readings only. See [YouTube key](#youtube-data-api-key-free). |
| `DISCORD_WEBHOOK_URL` | Optional | A Discord channel webhook → the new weekly plan, Monday/Wednesday reminders, hot jobs and failure alerts. See [Discord webhook](#discord-webhook). |
| `ALERT_IMAP_USER`, `ALERT_IMAP_PASSWORD` (+ `ALERT_IMAP_HOST`, `ALERT_IMAP_PORT`) | Optional | Login of a **dedicated** mailbox that receives LinkedIn / Indeed / Drushim / AllJobs job alerts. Gmail: an **app password**, not the account password. Host defaults to `imap.gmail.com`, port 993. Applied by running the setup script again. See [Job-alert mailbox](#job-alert-mailbox-linkedin--indeed--drushim--alljobs). |
| `N8N_API_KEY` | Optional | Only for the scripts in `tools/` (export / edit workflows from the command line). n8n → **Settings → n8n API → Create an API key**. |
| `N8N_ENCRYPTION_KEY` | Optional | Encrypts the credentials n8n stores. Leave empty and n8n generates one inside its volume. If you set it, do it before the first setup and never change it. |
| `N8N_PORT`, `WEB_PORT`, `DB_PORT` | Optional | Only if 5678 / 3000 / 5433 are already used on your PC. |

#### YouTube Data API key (free)

1. Open <https://console.cloud.google.com/> and create a project (any name). You do **not** need to start the free
   trial or add billing – the YouTube Data API works without it.
2. **APIs & Services → Library** → search **"YouTube Data API v3"** → **Enable**.
3. **APIs & Services → Credentials → Create credentials → API key**. Restrict it: *API restrictions* → only
   "YouTube Data API v3".
4. Put it in `.env` as `YOUTUBE_API_KEY=...`, then `docker compose up -d n8n`.

Free quota is 10,000 units/day; one weekly plan uses about 300.

#### Discord webhook

1. In your Discord server: **Server Settings → Integrations → Webhooks → New Webhook**, pick the channel, **Copy Webhook URL**.
2. Put it in `.env` as `DISCORD_WEBHOOK_URL=https://discord.com/api/webhooks/...`, then `docker compose up -d n8n`.
3. Test: n8n → *Discord reminders* → *Execute workflow* (sends now if anything in the plan is open).

Anyone with the URL can post to that channel – treat it like a password.

#### Job-alert mailbox (LinkedIn / Indeed / Drushim / AllJobs)

These sites forbid scraping, so the project never opens them. It reads the job-alert **emails** they send you instead.
Use a mailbox made **only for this** – not your personal email: n8n gets full read access to it.

1. Create a new Gmail account (any other provider with IMAP works too – set `ALERT_IMAP_HOST` / `ALERT_IMAP_PORT`).
2. Gmail: **Manage your Google Account → Security → 2-Step Verification** (turn it on), then
   <https://myaccount.google.com/apppasswords> → create an app password (any name). Gmail shows it once.
3. In `.env`: `ALERT_IMAP_USER=<the new address>` and `ALERT_IMAP_PASSWORD=<the app password>`.
4. Run the setup script again – it stores them as an n8n credential and turns on the *Job alert emails* workflow.
5. On each site, create job alerts that are sent to that address (e.g. "junior developer", location Israel):
   LinkedIn (*Jobs → Set alert*; alerts go to the account's **primary** email – add the new address to your existing
   account and make it primary under *Settings → Sign in & security → Email addresses*; do **not** open a second
   LinkedIn account, its terms allow one account per person), Indeed (*Get new jobs for this search by email* – no
   account needed), Drushim and AllJobs (*job agent / סוכן חכם*, registered with the new address and your real
   details). Confirm the subscription emails.
   A separate Gmail account for this is fine under Google's terms (several accounts per person are allowed; don't
   impersonate anyone or create accounts in bulk).

What happens then: new emails from those four sites are stored as they arrive (other senders are ignored). The next
pipeline run takes the job links out of each email, Claude (Haiku) names title / company / location, and the jobs
appear under **Jobs** (tag "LinkedIn alert" etc.) and go through screening like any other job. An alert has only a
short snippet, so the job page offers **"paste it here"**: open the post, copy its text, paste – the job is screened
again with the full text. Email formats change sometimes; if an alert brings no jobs, the email is still kept in
`alert_emails`.

---

## Everyday use

- **Website → This week**: the plan; tick quest steps, acceptance criteria, the coding quest's criteria, readings and videos.
- **Skills**: ranked list; set a status (`learning`, `done_learning`, `postponed`, `rejected`, …) – the next plan uses it.
  **▤ Table** (sortable, colored properties) or **▥ Board** (one column per status – drag a card to change its status;
  click a column title to fold it). Click a skill to open it in a side panel with its properties and your **notes**.
- **Jobs → Add a job**: paste a link (Greenhouse / Lever / Ashby / SmartRecruiters are fetched) or paste the text of a
  post from any other site. For a job from an alert email, the same form fills in its full text.
- **Resume**: upload a new PDF – skills and "ease" ratings are redone automatically.
- **Status**: last run of every step, and *Run now* buttons.

The PC must be on (and Docker running) for the schedules. Missed runs are caught up once when it is back. To start
Docker with Windows: Docker Desktop → Settings → General → *Start Docker Desktop when you sign in*.

## Customizing

- **Job boards**: add a company = add a row to the `job_sources` table (see `sql/002_more_sources.sql` for examples).
- **Location / seniority filters**: Code node *Normalize + filter* in the *Job intake* workflow, and the screening
  prompt `prompts/job-filter.system.md`. The defaults target junior roles in Israel or open remote.
- **Schedules / timezone**: the schedule trigger nodes in n8n; timezone is `Asia/Jerusalem` in `docker-compose.yml`.
- **Prompts**: `prompts/*.system.md` + `*.schema.json` (mounted read-only into n8n; changes apply on the next run).

After changing a workflow in the n8n editor, save it to the repo: put `N8N_API_KEY` in `.env`, run
`node tools/export-workflows.js` (needs Node.js on the PC), commit `workflows/`.

## Backups

The `backup` container dumps both databases (`career` = all your data, `n8n` = workflows, run history, encrypted
credentials) **once a day** into `backups/<date_time>/` and keeps the newest **14**. It checks every hour, so a day the PC
was off is backed up as soon as it is back. Each run shows on the Status page ("Database backup"), and 3 failures in a
row are reported on Discord. `backups/` is git-ignored – copy it to a cloud drive or USB stick now and then, a backup on
the same disk does not survive a broken disk.

```sh
docker compose exec backup sh /backup/backup.sh now          # back up right now
docker compose logs backup                                    # what it did
```

Restore the project data (replaces the current `career` data – stop n8n and the website first):

```sh
docker compose stop n8n web
docker compose exec backup sh -c 'pg_restore -h postgres -d career --clean --if-exists --no-owner /backups/<folder>/career.dump'
docker compose start n8n web
```

`n8n.dump` restores the same way into `-d n8n`. If n8n's data volume is lost too, run the setup script afterwards: it
re-creates the credentials from `.env`. Change the interval / how many are kept with `BACKUP_EVERY_HOURS` / `BACKUP_KEEP` in `.env`.

## Tools

| Path | What |
|---|---|
| `setup.ps1`, `setup.sh`, `tools/setup/` | Install / update (see above) |
| `tools/export-workflows.js` | n8n → `workflows/*.json` |
| `tools/build-blueprint.js` | All workflows → one file `blueprint/career-agent-n8n-blueprint.json` + overview `blueprint/README.md` |
| `tools/build-workflow-docs.js` | Every workflow explained + its canvas drawn → one file `docs/career-agent-workflows.pdf` (and .html) |
| `tools/backup/backup.sh` | Daily database backup (runs in the `backup` container) |
| `tools/describe-workflows.js` | Adds the explanation notes shown on every workflow canvas |
| `tools/check-code-nodes.js` | Syntax check of the Code nodes in a workflow JSON |
| `tools/history/` | How the workflows were generated step by step (reference only, don't run) |
| `prompts/*.test.js` | Tests of the plan / reminder / alert-email scripts: `node --test prompts/*.test.js` |
| `web/` | Website; `npm test`, `npm run typecheck`, dev mode in `CLAUDE.md` |

## Troubleshooting

| Problem | Fix |
|---|---|
| AI steps fail with "not logged in" | Step 5 again: `docker compose exec -it n8n claude` → `/login` |
| AI steps fail with a usage limit | Nothing to do – the work waits and the next run continues |
| Website says it can't reach the server | Docker Desktop is not running, or run `docker compose up -d` |
| Forgot the n8n password | `docker compose exec n8n n8n user-management:reset`, then `docker compose restart n8n` and create the account again (workflows and credentials are kept) |
| No videos in the plan | `YOUTUBE_API_KEY` missing or wrong; the plan's `video_note` says why |
| No jobs from alert emails | n8n → *Job alert emails* must be active (needs `ALERT_IMAP_*` + setup again); Gmail: IMAP on, app password (not the account password); check `alert_emails.jobs_found` |
| Discord says a step "failed 3 times in a row" | The message has the last error and a hint; details on the Status page. Fixed causes clear by themselves on the next successful run |
| Port already in use | Set `N8N_PORT` / `WEB_PORT` / `DB_PORT` in `.env`, run setup again |

Logs: `docker compose logs -f n8n` · run history: n8n → *Overview → Executions* · AI run log: table `automation_runs`.

## Project layout

```
docker-compose.yml   Postgres + n8n (with Claude Code) + website
Dockerfile.n8n       n8n image + Claude Code CLI
.env.example         template for .env (secrets, not committed)
setup.ps1 / setup.sh install / update
sql/                 database schema, views, functions (run in order)
workflows/           n8n workflows (exported JSON; n8n is the source of truth)
blueprint/           the whole automation as ONE importable n8n JSON + an overview (generated)
prompts/             AI prompts + JSON schemas + helper scripts run by n8n
web/                 website (server/, client/, shared/)
tools/               setup helpers, export / describe scripts, build history
files/               your resume (mounted into n8n as /files) – not committed
backups/             daily database backups – not committed
docs/                design notes (website plan)
CLAUDE.md            project context and decisions, for Claude Code
```

## Privacy

Your resume, the database and the Claude login stay on your PC (`files/` and Docker volumes, all git-ignored). Job
texts and your resume text are sent to Claude (Anthropic) through your own subscription when the AI steps run; so are
the job-alert emails, if you set up the mailbox (another reason to use one made only for that).
