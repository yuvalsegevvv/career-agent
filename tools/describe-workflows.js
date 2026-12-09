// Readability pass: replaces all sticky notes of each workflow with an overview note + one coloured section note per
// step group, adds a short note under key nodes (shown on the canvas), renames a few misleading nodes, moves a few
// nodes so sections don't overlap. Idempotent. Needs N8N_API_KEY in .env.
// usage (repo root): node tools/describe-workflows.js [--dry]   then: node tools/export-workflows.js
const fs = require('fs'), path = require('path');
const dir = path.join(__dirname, '..');
const flag = process.argv[2];
const DRY = flag === '--dry';
const env = Object.fromEntries(fs.readFileSync(path.join(dir, '.env'), 'utf8').split(/\r?\n/)
  .filter(l => /^\s*[A-Z0-9_]+\s*=/.test(l)).map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^['"]|['"]$/g, '')]; }));
const H = { 'X-N8N-API-KEY': env.N8N_API_KEY, 'Content-Type': 'application/json' };
const API = 'http://localhost:5678/api/v1/workflows';
const api = async (method, url, body) => {
  const r = await fetch(url, { method, headers: H, body: body && JSON.stringify(body) });
  const j = await r.json(); if (!r.ok) throw new Error(`${method} ${url} → ${r.status} ${JSON.stringify(j).slice(0, 300)}`); return j;
};

// n8n sticky colours: 1 yellow, 2 orange, 3 red, 4 green, 5 blue, 6 purple, 7 grey
const C = { start: 7, input: 5, ai: 6, save: 4, fail: 3, check: 2 };

// ---------- shared text for the 4 backlog-style AI workflows ----------
const START = (extra = '') => ({ title: '① Start', color: C.start, text:
  'Three ways in, same steps after:\n• **Called by pipeline** – the normal way (Sun–Thu 10:30 & 16:00)\n' +
  '• **Run manually** – test button in this editor\n• **Webhook** – "Run now" button on the website' + extra });
const AI = (model, task) => ({ title: '③ Ask Claude (one call for the whole batch)', color: C.ai, text:
  `Prompt is written to a temp file in \`/files/.ai\`, then \`claude -p\` (${model}, Pro subscription – no API key) ` +
  `runs with the system prompt + JSON schema from \`/prompts/${task}.*\`. **Parse result** checks the answer.` });
const FAIL = { title: '⑤ Failed (usage limit, bad JSON, timeout…)', color: C.fail, text:
  'Nothing is saved except a `failed` row in `automation_runs` (error text). The work is still waiting, so the next ' +
  'pipeline run simply tries again – nothing gets lost.' };
const SAVE = (what) => ({ title: '④ Save', color: C.save, text:
  `The raw answer goes to \`ai_results\`, then \`apply_ai_results()\` (SQL) writes ${what}. ` +
  'A `success` row in `automation_runs` shows up on the website Status page.' });
const AI_NOTES = {
  'Run manually': 'Test from the editor',
  'Webhook: run now (website)': 'Website "Run now" button',
  'Called by pipeline': 'Normal way in',
  'Prompt to file': 'Text → file',
  'Write prompt to /files/.ai': 'Temp file, deleted after',
  'Parse result': 'Valid JSON for every item?',
  'AI call OK?': 'true → save / false → log failure',
  'Store raw AI result': 'Table ai_results',
  'Log: success': 'automation_runs',
};

const CFG = {
  // ---------------- Career pipeline ----------------
  E01o2O7FK8tSzK3a: {
    about: '## Career pipeline – the main schedule\n' +
      '**Sun–Thu 10:30 & 16:00** (when HR posts jobs): scan the public job boards, then run every AI step once, in order. ' +
      'Like a Make scenario that calls other scenarios: each **Run:** node starts another workflow and waits for it.\n' +
      'Each step calls Claude **only if it has waiting work** (new jobs, new skills, changed resume, missing plan) – otherwise it costs nothing. ' +
      'If Claude fails (e.g. usage limit) the work stays waiting and the next run picks it up. A failing step does not stop the others.\n' +
      '**Website** (Add a job, resume upload, "Run AI steps now") starts the same chain **without** the scan. ' +
      '**Missed a slot** (PC off, Docker down)? *Catch-up check* runs this once when n8n is back.',
    sections: [
      { ...START(), text: '• **Schedule** – Sun–Thu 10:30 & 16:00\n• **Run manually** – editor test (with scan)\n' +
          '• **Webhook** – website, AI steps only (no scan)\n• **Called by catch-up check** – a missed slot (with scan)',
        nodes: ['Sun–Thu 10:30 & 16:00', 'Run manually', 'Webhook: AI steps only (website)', 'Called by catch-up check'] },
      { title: '② Scan the job boards', color: C.input, text: 'Logs `pipeline started`. Scans only if this run did not come from the website webhook.',
        nodes: ['Log: started', 'Scan job boards?', 'Run: job intake (scan)'] },
      { title: '③ AI steps, in order (each one skips itself if nothing waits)', color: C.ai,
        text: 'Resume → jobs from alert emails → screen new jobs → extract their skills → 🔥 hot job alert (no AI) → rate how easy each skill is for you → weekly plan (only when due). ' +
          'Order matters: each step uses the previous one\'s results.',
        nodes: ['Run: resume skills', 'Run: jobs from alert emails', 'Run: job screening', 'Run: job skills', 'Run: hot job alert', 'Run: skill ease', 'Run: weekly plan (if due)'] },
      { title: '④ Done', color: C.save, text: 'Logs `pipeline success` (Status page).', nodes: ['Log: finished'] },
    ],
    notes: {
      'Log: started': 'automation_runs: pipeline started',
      'Scan job boards?': 'false = website (AI steps only)',
      'Run: job intake (scan)': 'Public ATS APIs + HN, no AI',
      'Run: resume skills': 'Only if the resume changed',
      'Run: jobs from alert emails': 'LinkedIn/Indeed/Drushim/AllJobs emails',
      'Run: job screening': 'Junior + Israel/remote?',
      'Run: job skills': 'Skills each job asks for',
      'Run: hot job alert': 'Discord ping, great match',
      'Run: skill ease': 'How easy for you (1–5)',
      'Run: weekly plan (if due)': 'Friday, or later if missed',
      'Log: finished': 'automation_runs: pipeline success',
    },
  },

  // ---------------- Job intake ----------------
  '3DtG5rP2K7tA7L8e': {
    renames: { 'Gate: is a run due?': 'Get scan window' },
    about: '## Job intake – public job boards (no AI)\n' +
      'Started by the **Career pipeline**. Reads only **public, keyless, ToS-allowed** sources: Greenhouse / Lever / Ashby / ' +
      'SmartRecruiters boards of Israeli companies, remote boards (Himalayas, Jobicy, Remotive, RemoteOK) and HN "Who is hiring". ' +
      'Never LinkedIn / Indeed / Drushim / AllJobs / Facebook.\n' +
      'Keeps software roles in Israel or open remote, drops senior/lead/manager/intern. Saves new posts to `jobs` ' +
      '(duplicates skipped). Add a company = add a row to `job_sources`.\n' +
      '**A source that does not answer is skipped, the rest are still saved** (boards and HN both continue on error); ' +
      'the log row lists `failed_sources` and `hn` ok/failed.',
    sections: [
      { title: '① Start', color: C.start, text: '**Called by pipeline** (normal) or **Run manually**.', nodes: ['Called by pipeline', 'Run manually'] },
      { title: '② Time window', color: C.check, text: 'Looks at posts since the last successful scan (at least 7 days, at most 30) – a missed run leaves no gap.',
        nodes: ['Get scan window', 'Due (or manual)?', 'Log: started'] },
      { title: '③ Company boards + remote boards', color: C.input, text: 'One GET per active row of `job_sources`, then filter (title, seniority, location, date).',
        nodes: ['Get active sources', 'Fetch source (read-only GET)', 'Normalize + filter (IL/remote, junior)'] },
      { title: '③ Hacker News "Who is hiring?"', color: C.input, text: 'Latest monthly thread via the Algolia API; one job per top-level comment. If Algolia is down this branch gives no jobs – the scan goes on.',
        nodes: ['HN: find latest thread', 'HN: get thread comments', 'HN: normalize + filter'] },
      { title: '④ Save', color: C.save, text: 'Insert into `jobs`, skip ones already there (same source + id). Log success.',
        nodes: ['Merge', 'Drop empty items', 'Insert new jobs', 'Log: success'] },
    ],
    notes: {
      'Get scan window': 'cutoff = last success (7–30 days)',
      'Due (or manual)?': 'Pipeline / manual always pass',
      'Log: started': 'automation_runs: job_intake',
      'Get active sources': 'Table job_sources',
      'Fetch source (read-only GET)': 'One request per source',
      'Normalize + filter (IL/remote, junior)': 'Same shape for every ATS',
      'HN: find latest thread': 'Algolia search, continues on error',
      'HN: normalize + filter': 'Israel / open remote only',
      'Merge': 'Both lists together',
      'Insert new jobs': 'Skip on conflict = no duplicates',
      'Log: success': 'automation_runs',
    },
  },

  // ---------------- AI: resume ----------------
  ukyhRn9f9R994xfq: {
    move: { 'Log: failed (stays in backlog)': [2860, 480] },
    about: '## AI resume skills (Haiku, low effort)\n' +
      'Reads the resume PDF in `files/` and lists your skills with a level (basic / working / strong) plus a short profile. ' +
      '**Calls Claude only when the resume is new or changed** (text hash) – otherwise it stops after step ②. ' +
      'Your skills get status `already_known` (never overrides a status you set yourself).',
    sections: [
      { ...START(), nodes: ['Called by pipeline', 'Run manually', 'Webhook: run now (website)'] },
      { title: '② New or changed resume?', color: C.input, text: 'PDF → text → hash. Already processed → no output → the workflow stops here (no Claude call).',
        nodes: ['Read resume PDFs', 'PDF to text', 'Hash text', 'Already processed?', 'Keep one new resume', 'Get known skill names', 'Build one batch prompt'] },
      { ...AI('Haiku, low effort', 'resume-skills'), nodes: ['Prompt to file', 'Write prompt to /files/.ai', 'claude -p (Haiku, low effort)', 'Parse result', 'AI call OK?'] },
      { ...SAVE('`resume` + `resume_skills` + new `skills`'), nodes: ['Store raw AI result', 'Apply to skills tables', 'Log: success'] },
      { ...FAIL, nodes: ['Log: failed (stays in backlog)'] },
    ],
    notes: { ...AI_NOTES,
      'Read resume PDFs': '/files/*.pdf (one resume)',
      'Hash text': 'Detects a changed resume',
      'Already processed?': 'Same hash in table resume?',
      'Keep one new resume': 'Nothing new → stop',
      'Get known skill names': 'Keeps skill names consistent',
      'Build one batch prompt': 'Known skills + resume text',
      'claude -p (Haiku, low effort)': 'Prompt: /prompts/resume-skills.*',
      'Apply to skills tables': 'apply_ai_results()',
      'Log: failed (stays in backlog)': 'Retried next run',
    },
  },

  // ---------------- AI: screening ----------------
  aNdo8YyWTap1asdO: {
    move: { 'Log: failed (jobs stay in backlog)': [1760, 680] },
    about: '## AI job screening (Haiku, low effort)\n' +
      'For every new job: is it a developer role, how many years does it ask, and is it **relevant for you** (junior, Israel or open remote)? ' +
      'Up to 40 jobs in **one** Claude call. No new jobs → no call. The website\'s "Relevant" list comes from here.',
    sections: [
      { ...START(), nodes: ['Called by pipeline', 'Run manually', 'Webhook: run now (website)'] },
      { title: '② Waiting work', color: C.input, text: 'Jobs with no `job_screening` row yet (max 40). None → the workflow stops here.',
        nodes: ['Get backlog (unscreened jobs)', 'Build one batch prompt'] },
      { ...AI('Haiku, low effort', 'job-filter'), nodes: ['Prompt to file', 'Write prompt to /files/.ai', 'claude -p (Haiku, low effort)', 'Parse result', 'AI call OK?'] },
      { title: '④ Save', color: C.save, text: 'One `job_screening` row per job (role type, years asked, relevant, reason). Log success.',
        nodes: ['One row per job', 'Save screening results', 'Log: success'] },
      { ...FAIL, nodes: ['Log: failed (jobs stay in backlog)'] },
    ],
    notes: { ...AI_NOTES,
      'Get backlog (unscreened jobs)': 'Max 40 per run',
      'Build one batch prompt': 'All jobs in one prompt',
      'claude -p (Haiku, low effort)': 'Prompt: /prompts/job-filter.*',
      'One row per job': 'Split the list',
      'Save screening results': 'Table job_screening',
      'Log: failed (jobs stay in backlog)': 'Retried next run',
    },
  },

  // ---------------- AI: job skills ----------------
  PMvwSb6DxUhVHUwh: {
    move: { 'Log: failed (stays in backlog)': [1980, 480] },
    about: '## AI job skills (Haiku, low effort)\n' +
      'For screened **developer** jobs (relevant or not – wider demand signal): which skills each job asks for, required or nice-to-have. ' +
      'Up to 12 jobs per call. This feeds "most requested skills" on the Skills page.',
    sections: [
      { ...START(), nodes: ['Called by pipeline', 'Run manually', 'Webhook: run now (website)'] },
      { title: '② Waiting work', color: C.input, text: 'Screened dev jobs not processed yet (max 12) + the known skill names, so Claude reuses the same names.',
        nodes: ['Get backlog (jobs without skills)', 'Get known skill names', 'Build one batch prompt'] },
      { ...AI('Haiku, low effort', 'job-skills'), nodes: ['Prompt to file', 'Write prompt to /files/.ai', 'claude -p (Haiku, low effort)', 'Parse result', 'AI call OK?'] },
      { ...SAVE('`job_skills` + new `skills` and marks the jobs processed'), nodes: ['Store raw AI result', 'Apply to skills tables', 'Log: success'] },
      { ...FAIL, nodes: ['Log: failed (stays in backlog)'] },
    ],
    notes: { ...AI_NOTES,
      'Get backlog (jobs without skills)': 'Max 12 per run',
      'Get known skill names': 'Keeps skill names consistent',
      'Build one batch prompt': 'Known skills + job texts',
      'claude -p (Haiku, low effort)': 'Prompt: /prompts/job-skills.*',
      'Apply to skills tables': 'apply_ai_results()',
      'Log: failed (stays in backlog)': 'Retried next run',
    },
  },

  // ---------------- AI: skill ease ----------------
  fSUhhG7GEbvXMZhw: {
    renames: { 'Apply to skills tables': 'Save ease ratings' },
    move: { 'Log: failed (stays in backlog)': [1980, 480] },
    about: '## AI skill ease (Haiku, low effort)\n' +
      'For each skill that jobs ask for and you don\'t have strongly: **how easy is it for you to learn (1–5)**, given your resume. ' +
      'Part of the ranking: demand × gap × ease × AI-workflow bonus. A new resume → every skill is rated again.',
    sections: [
      { ...START(), nodes: ['Called by pipeline', 'Run manually', 'Webhook: run now (website)'] },
      { title: '② Waiting work', color: C.input, text: 'Candidate skills with no rating for the current resume (max 150) + your resume profile.',
        nodes: ['Get backlog (skills without ease)', 'Get resume', 'Build one batch prompt'] },
      { ...AI('Haiku, low effort', 'skill-ease'), nodes: ['Prompt to file', 'Write prompt to /files/.ai', 'claude -p (Haiku, low effort)', 'Parse result', 'AI call OK?'] },
      { ...SAVE('`skill_assessment` (ease 1–5 + reason)'), nodes: ['Store raw AI result', 'Save ease ratings', 'Log: success'] },
      { ...FAIL, nodes: ['Log: failed (stays in backlog)'] },
    ],
    notes: { ...AI_NOTES,
      'Get backlog (skills without ease)': 'Max 150 per run',
      'Get resume': 'Profile + your skills',
      'Build one batch prompt': 'Resume + skill list',
      'claude -p (Haiku, low effort)': 'Prompt: /prompts/skill-ease.*',
      'Save ease ratings': 'apply_ai_results() → skill_assessment',
      'Log: failed (stays in backlog)': 'Retried next run',
    },
  },

  // ---------------- AI: weekly plan ----------------
  orjGLRYOscOslVcL: {
    renames: { 'Apply to skills tables': 'Save the plan', 'Log: failed (stays in backlog)': 'Log: failed (retried later)' },
    move: { 'Not due – nothing to do': [440, 420], 'Log: failed (retried later)': [2200, 480] },
    about: '## AI weekly plan (Sonnet, medium effort)\n' +
      'Once a week: **top 3 skills**, **one hands-on quest** (with AI tools – most of the week), a short **coding quest** ' +
      '(~50–100 lines, LeetCode-style, written **by hand, no AI**, in a language jobs ask for; the quest uses it as a module the AI may not edit), ' +
      '2–4 readings and YouTube videos. Input = the 10 best-ranked skills, languages in demand, ' +
      'your resume, the last 2 plans and what you already marked as learned (so nothing repeats).\n' +
      'After Claude: reading links are checked (dead ones dropped) and videos are found with the YouTube Data API (free key).',
    sections: [
      { ...START('\n• **Friday 08:00** – its own schedule'), nodes: ['Friday 08:00', 'Called by pipeline', 'Run manually', 'Webhook: run now (website)'] },
      { title: '② Is a plan due?', color: C.check, text: 'Due = no plan for this week yet, the week\'s jobs are processed and no failure in the last 3 h. ' +
          'Manual / website run = **regenerate** (replaces this week\'s plan).',
        nodes: ['Gate: plan due?', 'Due (or run manually)?', 'Not due – nothing to do'] },
      { title: '③ Input', color: C.input, text: 'Top 10 of `skill_priorities`, `language_demand`, resume, last 2 plans, already learned.',
        nodes: ['Get ranked candidates + resume', 'Build one batch prompt'] },
      { title: '④ Ask Claude, then add links', color: C.ai, text: '`claude -p` (Sonnet, medium) with `/prompts/weekly-plan.*`, then ' +
          '`check-reading-urls.js` (drops dead links) and `finish-plan.js` (drops learned material, adds YouTube videos).',
        nodes: ['Prompt to file', 'Write prompt to /files/.ai', 'claude -p (Sonnet, medium effort)', 'Parse result', 'AI call OK?'] },
      { title: '⑤ Save + post to Discord', color: C.save, text: '`apply_weekly_plan()` spreads the answer into `weekly_plans`, `weekly_plan_skills`, `plan_quests` and `plan_items` (one row per step, criterion, reading, video). Shows on the website "This week" page. ' +
          'Then **Discord notices** posts the plan (top 3 skills, quests, readings, videos) to Discord.',
        nodes: ['Store raw AI result', 'Save the plan', 'Log: success', 'Run: Discord notices'] },
      { title: '⑥ Failed', color: C.fail, text: 'Only a `failed` row is saved. The plan is tried again after 3 h, on the next pipeline run.',
        nodes: ['Log: failed (retried later)'] },
    ],
    notes: { ...AI_NOTES,
      'Friday 08:00': 'Weekly slot',
      'Gate: plan due?': 'SQL, no AI',
      'Due (or run manually)?': 'Manual / website = regenerate',
      'Not due – nothing to do': 'Lets the pipeline continue',
      'Get ranked candidates + resume': 'Top 10 skills + history',
      'Build one batch prompt': 'Needs ≥ 3 candidates',
      'claude -p (Sonnet, medium effort)': 'Then link check + YouTube',
      'Save the plan': 'apply_ai_results() → plan tables',
      'Log: failed (retried later)': 'Retried after 3 h',
    },
  },

  // ---------------- Catch-up check ----------------
  KhokuMQmanoUnq6n: {
    move: { 'Reminder missed?': [520, 760], 'Run: Discord reminder': [780, 760] },
    about: '## Catch-up check – runs what was missed while the PC was off\n' +
      'Runs when n8n starts and every 10 minutes. **Database only – no Claude.** Successful checks are not saved, so ' +
      'Executions only shows real runs.\nSeveral missed slots in a row = **one** run (the scan covers everything since the last success).',
    sections: [
      { title: '① Start', color: C.start, text: '• **n8n started** (PC / Docker back)\n• **Every 10 min** (:05, :15 …)\n• **Run manually**',
        nodes: ['Every 10 min (:05, :15 …)', 'n8n started', 'Run manually'] },
      { title: '② What was missed?', color: C.check, text: 'One SQL query (views `missed_runs`, `reminder_missed`).', nodes: ['Missed a run?'] },
      { title: '③ Missed pipeline slot or Friday plan', color: C.input, text: 'Pipeline slot missed → run the pipeline once (it also makes a due plan). ' +
          'Else only the plan is due → run the weekly plan.',
        nodes: ['Pipeline slot missed?', 'Run: Career pipeline (once)', 'Weekly plan missed?', 'Run: weekly plan', 'Nothing missed'] },
      { title: '④ Missed Discord reminder', color: C.ai, text: 'Mon/Wed 10:00 reminder not sent → send it now (same day only, until 22:00).',
        nodes: ['Reminder missed?', 'Run: Discord reminder'] },
      { title: '⑤ Discord notices', color: C.fail, text: 'A task failed 3 times in a row, or a plan post failed → **Discord notices** sends it (view `notices_pending`).',
        nodes: ['Notice waiting?', 'Run: Discord notices'] },
    ],
    notes: {
      'Missed a run?': 'SQL, no AI',
      'Run: Career pipeline (once)': 'Scan + AI steps',
      'Run: weekly plan': 'Its own gate decides',
      'Reminder missed?': 'Same day, 10:03–22:00',
    },
  },

  // ---------------- Discord reminders ----------------
  DAeACvr3sb9G0cXI: {
    about: '## Discord reminders – unfinished weekly-plan items (no AI)\n' +
      '**Monday 10:00**: only if at most half of the checkpoints (quest steps, criteria, readings, videos) are ticked. ' +
      '**Wednesday 10:00**: if anything is still open. Pings @everyone.\nMissed (PC off)? The catch-up check sends it once, same day. ' +
      '**Run manually** = send now if anything is open. Webhook URL: `DISCORD_WEBHOOK_URL` in `.env`.',
    sections: [
      { title: '① Start', color: C.start, text: '• **Mon & Wed 10:00**\n• **Run manually** (always sends if anything is open)\n• **Called by catch-up check**',
        nodes: ['Mon & Wed 10:00', 'Run manually', 'Called by catch-up check'] },
      { title: '② This week\'s plan', color: C.input, text: 'Plan + ticks from the view `reminder_input`, written to a temp file.',
        nodes: ["This week's plan + ticks", 'Input to file', 'Write to /files/.ai'] },
      { title: '③ Decide + send', color: C.ai, text: '`/prompts/discord-remind.js` applies the Monday/Wednesday rule, builds the message and posts it to Discord.',
        nodes: ['Decide + send to Discord', 'Parse result', 'OK?'] },
      { title: '④ Log', color: C.save, text: '`automation_runs` task `discord_reminder` (Status page). A failed send is retried hourly by the catch-up check, same day.',
        nodes: ['Log: success (sent or not needed)', 'Log: failed (retried hourly today)'] },
    ],
    notes: {
      "This week's plan + ticks": 'View reminder_input',
      'Decide + send to Discord': 'node /prompts/discord-remind.js',
      'Parse result': 'sent / reason / error',
    },
  },

  // ---------------- Hot job alert ----------------
  P38U8VFvIXYBCpAd: {
    move: { 'No hot job': [520, 460], 'Log: failed (retried next run)': [2080, 440] },
    about: '## Hot job alert – Discord ping for a great resume match (no AI)\n' +
      'Runs inside the **Career pipeline**, right after the job-skills step. A job is **hot** when it is relevant for you ' +
      '(screening), matches **≥ 50 %** of its skills with your resume (required skills count double; strong 1.0, working 0.8, ' +
      'basic 0.4), lists at least 4 skills and was found in the last 14 days. Typical relevant jobs match ~20 %.\n' +
      'One message (@everyone) for all new hot jobs; each job is alerted **once** (table `hot_job_alerts`). Rules: view `hot_jobs_pending` (sql/010).',
    sections: [
      { title: '① Start', color: C.start, text: '**Called by pipeline** (normal) or **Run manually**.', nodes: ['Called by pipeline', 'Run manually'] },
      { title: '② Any hot job?', color: C.check, text: 'One SQL query on the view `hot_jobs_pending`. None → stops here (pipeline continues).',
        nodes: ['Hot jobs waiting', 'Any hot job?', 'No hot job'] },
      { title: '③ Send', color: C.ai, text: '`/prompts/discord-hot-jobs.js` builds the message (match %, skills you have / miss, link to the post) and posts it.',
        nodes: ['Input to file', 'Write to /files/.ai', 'Send to Discord', 'Parse result', 'OK?'] },
      { title: '④ Remember + log', color: C.save, text: 'Marks the jobs in `hot_job_alerts` so they never alert twice. No Discord URL set → marked as not sent.',
        nodes: ['Mark as alerted', 'Log: success'] },
      { title: '⑤ Failed', color: C.fail, text: 'Discord error → nothing marked; the next pipeline run tries again.', nodes: ['Log: failed (retried next run)'] },
    ],
    notes: {
      'Hot jobs waiting': 'View hot_jobs_pending',
      'Send to Discord': 'node /prompts/discord-hot-jobs.js',
      'Mark as alerted': 'Table hot_job_alerts',
      'No hot job': 'Lets the pipeline continue',
    },
  },

  // ---------------- Job alert emails (IMAP) ----------------
  FrUdJNcAIAn4Al7S: {
    about: '## Job alert emails – LinkedIn / Indeed / Drushim / AllJobs (no AI)\n' +
      'Those sites forbid scraping, so they are **never fetched**. Instead a **dedicated mailbox** (not your personal email) ' +
      'is subscribed to their own job alerts, and this workflow reads it over IMAP (like Make\'s "Watch emails"). ' +
      'It reacts to new mail right away and catches up on mail that arrived while n8n was off.\n' +
      'Only emails **from the four sites** are kept, stored as they are in `alert_emails` (Message-ID = no duplicates). ' +
      'The jobs are taken out later by the pipeline step *AI: jobs from alert emails*. ' +
      'Inactive until `ALERT_IMAP_USER` / `ALERT_IMAP_PASSWORD` are in `.env` and setup was re-run.',
    sections: [
      { title: '① New email', color: C.start, text: 'IMAP trigger on INBOX. Read-only: emails are not moved, deleted or marked.',
        nodes: ['New email in the alert mailbox'] },
      { title: '② Keep + store', color: C.save, text: 'Sender domain decides the site; other senders are ignored. Row in `alert_emails`, logged as `alert_email` (Status page).',
        nodes: ['Keep job-site alerts', 'Store alert emails', 'Log: stored'] },
    ],
    notes: {},
  },

  // ---------------- AI: jobs from alert emails ----------------
  P0TepnLVXTKRTQYh: {
    about: '## AI: jobs from alert emails (Haiku, low effort)\n' +
      'Pipeline step **before job screening**. `/prompts/alert-jobs.js` takes the job links out of each stored alert email ' +
      'itself (tracking redirects are decoded, never opened); Claude only names title / company / location for those links. ' +
      'A link Claude invents cannot get in. Up to 15 emails per call; no waiting email → no Claude call.\n' +
      'The jobs have only the snippet from the email. Paste the posting text on the website (Add a job, same link) to fill it in.',
    sections: [
      { ...START(), nodes: ['Called by pipeline', 'Run manually', 'Webhook: run now (website)'] },
      { title: '② Waiting work', color: C.input, text: 'Alert emails not parsed yet (max 15), as one JSON file.',
        nodes: ['Get backlog (alert emails)', 'Emails as one JSON file'] },
      { title: '③ Links + one Claude call', color: C.ai, text: '`node /prompts/alert-jobs.js` finds the job links per site, then one `claude -p` (Haiku, low) with `/prompts/alert-jobs.*`. **Parse result** checks the answer.',
        nodes: ['Prompt to file', 'Write emails to /files/.ai', 'alert-jobs.js (links + claude -p Haiku)', 'Parse result', 'AI call OK?'] },
      { ...SAVE('the jobs into `jobs` (`apply_alert_jobs`) and marks the emails parsed'), nodes: ['Store raw AI result', 'Add the jobs', 'Log: success'] },
      { ...FAIL, nodes: ['Log: failed (emails stay pending)'] },
    ],
    notes: { ...AI_NOTES,
      'Get backlog (alert emails)': 'Max 15 per run',
      'Emails as one JSON file': 'Input for alert-jobs.js',
      'alert-jobs.js (links + claude -p Haiku)': 'Prompt: /prompts/alert-jobs.*',
      'Add the jobs': 'apply_ai_results() → jobs',
      'Log: failed (emails stay pending)': 'Retried next run',
    },
  },

  // ---------------- Discord notices ----------------
  tk1jeqSKecH3vQLh: {
    move: { 'Nothing to send': [520, 460] },
    about: '## Discord notices – new weekly plan + repeated failures (no AI)\n' +
      '• **New weekly plan**: called by *AI weekly plan* right after a plan is saved → posts the top 3 skills, the quest, ' +
      'the coding quest, readings and videos. A regenerated plan is posted again as "updated".\n' +
      '• **Failure alert**: a task that failed **3 runs in a row** (e.g. Claude logged out, mailbox password revoked, backup ' +
      'failing) is posted **once per streak**; a success ends the streak.\n' +
      'The *Catch-up check* calls this every 10 min when something waits, so a failed Discord post is retried. ' +
      'Rules: views `notices_pending`, `failure_streaks` (sql/014). Discord not set → notices are only marked, so nothing floods later.',
    sections: [
      { title: '① Start', color: C.start, text: '**Called by** the weekly plan or the catch-up check, or **Run manually**.',
        nodes: ['Called by weekly plan / catch-up check', 'Run manually'] },
      { title: '② Anything to send?', color: C.check, text: 'One SQL query on `notices_pending`. Nothing → stops here.',
        nodes: ['Notices waiting', 'Anything to send?', 'Nothing to send'] },
      { title: '③ Send', color: C.ai, text: '`/prompts/discord-notify.js` builds one message per notice and posts it.',
        nodes: ['Input to file', 'Write to /files/.ai', 'Send to Discord', 'Parse result'] },
      { title: '④ Remember + log', color: C.save, text: 'Sent (or Discord not set) → `discord_notices`, never sent twice. A failed post stays waiting → retried in 10 min.',
        nodes: ['Mark as handled', 'Log'] },
    ],
    notes: {
      'Notices waiting': 'View notices_pending',
      'Send to Discord': 'node /prompts/discord-notify.js',
      'Mark as handled': 'Table discord_notices',
      'Log': 'automation_runs: discord_notice',
    },
  },

  // ---------------- Website fetch job ----------------
  QhoisG2IWRngHGpM: {
    about: '## Website – fetch one job from a public ATS API\n' +
      'Used by the website\'s **Add a job** page when you paste a Greenhouse / Lever / Ashby / SmartRecruiters link. ' +
      'The website sends `{ats, board, jobId}`; the URL is built here **only from validated parts**, so nothing else can be fetched. ' +
      'Does not write to the database – the website saves the job and then starts the AI steps.',
    sections: [],
    notes: {
      'Webhook: POST /career/fetch-job': 'Called by the website',
      'Build API request': 'Only allowed ATS URLs',
      'GET public ATS API': 'Read-only, no key',
      'Normalize job': 'Same shape as job intake',
      'Respond to website': '{ok, job} or {ok:false, error}',
    },
  },

  // ---------------- Test ----------------
  qDeqHKSSkw8HRYLd: {
    about: '## Test – `claude -p` from n8n (inactive)\nSetup check only: runs `claude -p "reply with OK"` inside the n8n container ' +
      'and parses the JSON. Use it to see if Claude is still logged in. Not part of the schedule.',
    sections: [], notes: {},
  },
};

// ---------- helpers ----------
const NODE = 100, PAD = 40, NOTE_H = 70, LINE = 21;
const textLines = (s, width) => s.split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.replace(/\*\*|`/g, '').length * 7.4 / (width - 30))), 0);

function rename(w, from, to) {
  if (!w.nodes.some(n => n.name === from)) return;
  for (const n of w.nodes) {
    if (n.name === from) n.name = to;
    const esc = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    n.parameters = JSON.parse(JSON.stringify(n.parameters)
      .replace(new RegExp(`\\$\\((\\\\?["'])${esc}\\1\\)`, 'g'), (m, q) => `$(${q}${to}${q})`)
      .replace(new RegExp(`\\$node\\[(\\\\?["'])${esc}\\1\\]`, 'g'), (m, q) => `$node[${q}${to}${q}]`));
  }
  const c = {};
  for (const [k, v] of Object.entries(w.connections)) {
    for (const outs of Object.values(v)) for (const o of outs) for (const t of (o || [])) if (t.node === from) t.node = to;
    c[k === from ? to : k] = v;
  }
  w.connections = c;
}

function apply(w, cfg) {
  for (const [a, b] of Object.entries(cfg.renames || {})) rename(w, a, b);
  w.nodes = w.nodes.filter(n => n.type !== 'n8n-nodes-base.stickyNote');
  const by = Object.fromEntries(w.nodes.map(n => [n.name, n]));
  for (const [name, pos] of Object.entries(cfg.move || {})) { if (!by[name]) throw new Error('move: no node ' + name); by[name].position = pos; }
  for (const n of w.nodes) {
    if (cfg.notes[n.name]) { n.notes = cfg.notes[n.name]; n.notesInFlow = true; }
    else if (n.notes && n.notesInFlow) { delete n.notes; delete n.notesInFlow; }
  }
  for (const name of Object.keys(cfg.notes)) if (!by[name] && !(name in AI_NOTES)) throw new Error('note: no node ' + name);

  // triggers column: keep it clear of the next section (sticky min width 240)
  const start = cfg.sections.find(s => s.title.startsWith("① Start"));
  if (start) { const others = w.nodes.filter(n => !start.nodes.includes(n.name)); const left = Math.min(...others.map(n => n.position[0]));
    for (const x of start.nodes) by[x].position = [left - 260, by[x].position[1]]; }
  const boxes = [];
  for (const [i, s] of cfg.sections.entries()) {
    const ns = s.nodes.map(x => { if (!by[x]) throw new Error(`section ${s.title}: no node ${x}`); return by[x]; });
    const xs = ns.map(n => n.position[0]), ys = ns.map(n => n.position[1]);
    const x0 = Math.min(...xs) - PAD, x1 = Math.max(...xs) + NODE + PAD;
    const width = Math.max(x1 - x0, 240);
    const content = `### ${s.title}\n${s.text}`;
    const head = 30 + textLines(content, width) * LINE + 10;
    const y0 = Math.min(...ys) - head, y1 = Math.max(...ys) + NODE + NOTE_H;
    boxes.push({ s, x0, y0, x1: x0 + width, y1, names: new Set(s.nodes) });
    w.nodes.push({ id: `sec-${i}`, name: `Section ${i + 1}`, type: 'n8n-nodes-base.stickyNote', typeVersion: 1,
      position: [x0, y0], parameters: { content, width, height: y1 - y0, color: s.color } });
  }
  // overlap checks
  const warn = [];
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    if (a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1) warn.push(`overlap: ${a.s.title} / ${b.s.title}`);
  }
  for (const n of w.nodes) if (n.type !== 'n8n-nodes-base.stickyNote') for (const b of boxes)
    if (!b.names.has(n.name) && n.position[0] + NODE > b.x0 && n.position[0] < b.x1 && n.position[1] + NODE > b.y0 && n.position[1] < b.y1)
      warn.push(`node ${n.name} inside ${b.s.title}`);

  const real = w.nodes.filter(n => n.type !== 'n8n-nodes-base.stickyNote');
  const minX = Math.min(...real.map(n => n.position[0]), ...boxes.map(b => b.x0));
  const maxX = Math.max(...real.map(n => n.position[0] + NODE), ...boxes.map(b => b.x1));
  const minY = Math.min(...real.map(n => n.position[1]), ...boxes.map(b => b.y0));
  const width = Math.min(Math.max(maxX - minX, 700), 1100);
  const height = 30 + textLines(cfg.about, width) * LINE + 20;
  w.nodes.push({ id: 'about', name: 'About this workflow', type: 'n8n-nodes-base.stickyNote', typeVersion: 1,
    position: [minX, minY - height - 40], parameters: { content: cfg.about, width, height, color: 1 } });
  return warn;
}

(async () => {
  for (const [id, cfg] of Object.entries(CFG)) {
    const w = await api('GET', `${API}/${id}`);
    const warn = apply(w, cfg);
    console.log(`${w.name.slice(0, 50).padEnd(50)} ${w.nodes.length} nodes` + (warn.length ? '\n   ⚠ ' + warn.join('\n   ⚠ ') : ''));
    if (!DRY) await api('PUT', `${API}/${id}`, { name: w.name, nodes: w.nodes, connections: w.connections, settings: w.settings });
  }
})().catch(e => { console.error(e.message); process.exit(1); });
