# Workflow build history (read-only reference)

These scripts are how the n8n workflows were first generated and later changed through the n8n public API,
step by step, while the project was built. They are kept to show the reasoning and the code that went into each
workflow (the Code-node sources `normalize.js` / `hn.js`, the gate SQL, etc.).

**Do not run them.** Later scripts changed what earlier ones built (e.g. `build.js` made an hourly job intake that
`pipeline.js` later replaced), so running an old one would bring back old behaviour.

The current, complete version of every workflow is in [`../../workflows/`](../../workflows/) — that is what
`setup.ps1` / `setup.sh` import. To change a workflow: edit it in the n8n editor, then run
`node tools/export-workflows.js` and commit the JSON.

| Script | What it did |
|---|---|
| `build.js`, `normalize.js`, `hn.js`, `gate.sql` | Job intake workflow + its Code-node sources |
| `build-screen.js` | AI job screening |
| `build-skills.js` | AI resume skills, AI job skills, AI skill ease, AI weekly plan (shared backlog pattern) |
| `build-fetch-job.js` | Website "fetch one job" webhook |
| `add-run-webhooks.js` | "Run now" webhooks for the website |
| `pipeline.js` | Replaced hourly schedules with the Career pipeline (Sun–Thu 10:30 & 16:00) |
| `plan-videos.js` | Weekly plan: learned items + YouTube videos |
| `catchup.js` | Catch-up check for missed runs |
| `remind-wf.js` | Discord reminders |
| `set-schedule.js` | Small helper to change a trigger's schedule |
| `hot-jobs-wf.js` | Hot job alert workflow + its step in the pipeline |
| `coding-quest-wf.js` | Weekly plan: language demand input + coding quest check |
