// Job-alert emails (user request 2026-12-07): creates the two workflows and adds the AI step to the pipeline.
//   "Job alert emails (IMAP)"      IMAP trigger on the dedicated alert mailbox → alert_emails (no AI). Stays INACTIVE
//                                  until the IMAP credential exists (setup creates it from .env, then publishes it).
//   "AI: jobs from alert emails"   pipeline step before screening: prompts/alert-jobs.js → ai_results → apply_alert_jobs.
// Node templates are copied from workflows/ai-job-skills.json. Idempotent (finds workflows by name).
// usage (repo root): node tools/history/job-alerts-wf.js   then: node tools/export-workflows.js <id>=<file> …
const fs = require('fs'), path = require('path');
const dir = path.join(__dirname, '..', '..');
const env = Object.fromEntries(fs.readFileSync(path.join(dir, '.env'), 'utf8').split(/\r?\n/)
  .filter(l => /^\s*[A-Z0-9_]+\s*=/.test(l)).map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^['"]|['"]$/g, '')]; }));
const H = { 'X-N8N-API-KEY': env.N8N_API_KEY, 'Content-Type': 'application/json' };
const API = `http://localhost:${env.N8N_PORT || 5678}/api/v1`;
const api = async (method, p, body) => {
  const r = await fetch(API + p, { method, headers: H, body: body && JSON.stringify(body) });
  const j = await r.json(); if (!r.ok) throw new Error(`${method} ${p} → ${r.status} ${JSON.stringify(j).slice(0, 300)}`); return j;
};
const clone = (o) => JSON.parse(JSON.stringify(o));
const tpl = require(path.join(dir, 'workflows', 'ai-job-skills.json'));
const T = (name) => clone(tpl.nodes.find(n => n.name === name));
const PG = { postgres: { id: 'rcgjFnuTerT36c55', name: 'Postgres – career DB' } };
const IMAP_CRED = { imap: { id: 'ImapJobAlerts001', name: 'Job-alert mailbox (IMAP)' } };
const SETTINGS = { timezone: 'Asia/Jerusalem', executionOrder: 'v1' };
const link = (from, to) => ({ [from]: { main: [[{ node: to, type: 'main', index: 0 }]] } });

// ---------- 1. IMAP intake ----------
const KEEP = `// Only emails sent by the four job sites are kept (sign-up mails etc. from other senders are ignored).
// Message-ID is the dedupe key; the body is stored as received – links are read later, never opened.
const SITES = { linkedin: 'linkedin.com', indeed: 'indeed.com', drushim: 'drushim.co.il', alljobs: 'alljobs.co.il' };
const out = [];
for (const { json: m } of $input.all()) {
  const from = String(m.from || '');
  const addr = (from.match(/<([^>]+)>/) || [, from])[1].trim().toLowerCase();
  const domain = addr.split('@')[1] || '';
  const site = Object.keys(SITES).find(s => domain === SITES[s] || domain.endsWith('.' + SITES[s]));
  if (!site) continue;
  const mid = String((m.metadata || {})['message-id'] || '').trim() || ('no-id:' + addr + ':' + m.date + ':' + m.subject);
  const d = new Date(m.date);
  out.push({ json: { message_id: mid.slice(0, 500), site, sender: addr, subject: String(m.subject || '').slice(0, 500),
                     received_at: isNaN(d) ? new Date().toISOString() : d.toISOString(),
                     body_html: m.textHtml || null, body_text: m.textPlain || null } });
}
return out;`;

const intake = {
  name: 'Job alert emails (IMAP) – store LinkedIn / Indeed / Drushim / AllJobs alerts',
  nodes: [
    { id: 'alert-imap', name: 'New email in the alert mailbox', type: 'n8n-nodes-base.emailReadImap', typeVersion: 2.2,
      position: [0, 200], notesInFlow: true, notes: 'Dedicated mailbox, read-only',
      parameters: { mailbox: 'INBOX', postProcessAction: 'nothing', format: 'simple', downloadAttachments: false,
                    options: { customEmailConfig: '["ALL"]', trackLastMessageId: true } },
      credentials: IMAP_CRED },
    { id: 'alert-keep', name: 'Keep job-site alerts', type: 'n8n-nodes-base.code', typeVersion: 2, position: [260, 200],
      notesInFlow: true, notes: 'By sender domain', parameters: { jsCode: KEEP } },
    { id: 'alert-store', name: 'Store alert emails', type: 'n8n-nodes-base.postgres', typeVersion: 2.6, position: [520, 200],
      notesInFlow: true, notes: 'Skip on conflict = no duplicates',
      parameters: { schema: { __rl: true, mode: 'name', value: 'public' }, table: { __rl: true, mode: 'name', value: 'alert_emails' },
                    columns: { mappingMode: 'autoMapInputData', value: {}, matchingColumns: [], schema: [] },
                    options: { skipOnConflict: true } },
      credentials: PG },
    { id: 'alert-log', name: 'Log: stored', type: 'n8n-nodes-base.postgres', typeVersion: 2.6, position: [780, 200],
      notesInFlow: true, notes: 'automation_runs (Status page)', executeOnce: true, alwaysOutputData: true,
      parameters: { operation: 'executeQuery', options: {},
                    query: "=INSERT INTO automation_runs (task, status, items, details)\nVALUES ('alert_email', 'success', {{ $('Keep job-site alerts').all().length }},\n        jsonb_build_object('sites', '{{ [...new Set($('Keep job-site alerts').all().map(i => i.json.site))].join(',') }}'));" },
      credentials: PG },
  ],
  connections: { ...link('New email in the alert mailbox', 'Keep job-site alerts'), ...link('Keep job-site alerts', 'Store alert emails'),
                 ...link('Store alert emails', 'Log: stored') },
  settings: SETTINGS,
};

// ---------- 2. AI step ----------
const PARSE = `// Output of prompts/alert-jobs.js: one JSON line. Anything unexpected = failed run; the emails stay pending.
const ex = $input.first().json;
let r;
try {
  const line = String(ex.stdout || '').trim().split('\\n').filter(Boolean).pop();
  if (!line) throw new Error('no output from alert-jobs.js');
  r = JSON.parse(line);
  if (r.ok && !(r.payload && Array.isArray(r.payload.emails))) throw new Error('no payload');
} catch (e) {
  r = { ok: false, error: String(e.message || e).slice(0, 800) + (ex.stderr ? ' | ' + String(ex.stderr).slice(0, 400) : '') };
}
const jobs = r.ok ? r.payload.emails.reduce((n, e) => n + e.jobs.length, 0) : 0;
return [{ json: { ok: !!r.ok, error: r.error || null, limit_hit: !!r.limit_hit, payload: r.payload || null, usage: r.usage || null,
                  stats: r.stats || null, jobs } }];`;

function aiStep() {
  const trig = T('Called by pipeline'), manual = T('Run manually'), hook = T('Webhook: run now (website)');
  hook.parameters.path = 'career/run/alert-jobs';
  hook.webhookId = 'career-run-alert-jobs';
  const backlog = T('Get backlog (jobs without skills)');
  Object.assign(backlog, { name: 'Get backlog (alert emails)', notes: 'Max 15 per run' });
  backlog.parameters.query = 'SELECT id, site, subject, body_html, body_text\nFROM alert_emails\nWHERE parsed_at IS NULL\nORDER BY received_at, id\nLIMIT 15;';
  const toJson = T('Build one batch prompt');
  Object.assign(toJson, { name: 'Emails as one JSON file', notes: 'Input for alert-jobs.js' });
  toJson.parameters.jsCode = 'const rows = $input.all().map(i => i.json);\nreturn [{ json: { text: JSON.stringify(rows), ids: rows.map(r => r.id) } }];';
  const toFile = T('Prompt to file');
  toFile.parameters.sourceProperty = 'text';
  toFile.parameters.options.fileName = 'emails.json';
  const write = T('Write prompt to /files/.ai');
  write.name = 'Write emails to /files/.ai';
  write.parameters.fileName = '=/files/.ai/alerts-{{ $execution.id }}.json';
  const cmd = T('claude -p (Haiku, low effort)');
  Object.assign(cmd, { name: 'alert-jobs.js (links + claude -p Haiku)', notes: 'Prompt: /prompts/alert-jobs.*' });
  cmd.parameters.command = '=cd /files/.ai && F=alerts-{{ $execution.id }}.json && timeout 900 node /prompts/alert-jobs.js run $F; rm -f $F; exit 0';
  const parse = T('Parse result');
  parse.parameters.jsCode = PARSE;
  const ok = T('AI call OK?');
  const store = T('Store raw AI result');
  store.parameters.columns.value = { task: 'alert_jobs', payload: '={{ JSON.stringify($json.payload) }}' };
  const apply = T('Apply to skills tables');
  Object.assign(apply, { name: 'Add the jobs', notes: 'apply_ai_results() → jobs' });
  const logOk = T('Log: success');
  logOk.parameters.columns.value = {
    task: 'alert_jobs', status: '={{ $json.apply_error ? "failed" : "success" }}',
    items: "={{ $('Parse result').first().json.jobs }}", error: '={{ $json.apply_error || "" }}',
    details: "={{ JSON.stringify({ emails: $('Emails as one JSON file').first().json.ids.length, stats: $('Parse result').first().json.stats, usage: $('Parse result').first().json.usage }) }}",
  };
  const logFail = T('Log: failed (stays in backlog)');
  logFail.name = 'Log: failed (emails stay pending)';
  logFail.parameters.columns.value.task = 'alert_jobs';
  const nodes = [trig, manual, hook, backlog, toJson, toFile, write, cmd, parse, ok, store, apply, logOk, logFail];
  nodes.forEach((n, i) => { n.id = 'alert-ai-' + i; });
  const connections = {
    ...link(trig.name, backlog.name), ...link(manual.name, backlog.name), ...link(hook.name, backlog.name),
    ...link(backlog.name, toJson.name), ...link(toJson.name, toFile.name), ...link(toFile.name, write.name),
    ...link(write.name, cmd.name), ...link(cmd.name, parse.name), ...link(parse.name, ok.name),
    [ok.name]: { main: [[{ node: store.name, type: 'main', index: 0 }], [{ node: logFail.name, type: 'main', index: 0 }]] },
    ...link(store.name, apply.name), ...link(apply.name, logOk.name),
  };
  return { name: 'AI: jobs from alert emails (Haiku, low effort)', nodes, connections, settings: SETTINGS };
}

async function upsert(wf) {
  const list = await api('GET', '/workflows?limit=250');
  const found = list.data.find(w => w.name === wf.name);
  if (found) { await api('PUT', `/workflows/${found.id}`, wf); return found.id; }
  return (await api('POST', '/workflows', wf)).id;
}

(async () => {
  const intakeId = await upsert(intake);
  const aiId = await upsert(aiStep());
  await api('POST', `/workflows/${aiId}/activate`);           // its webhook = "Run now" on the website

  // pipeline: resume skills → jobs from alert emails → job screening
  const p = await api('GET', '/workflows/E01o2O7FK8tSzK3a');
  const STEP = 'Run: jobs from alert emails';
  if (!p.nodes.some(n => n.name === STEP)) {
    const scr = p.nodes.find(n => n.name === 'Run: job screening');
    for (const n of p.nodes) if (!n.type.includes('stickyNote') && n.position[0] >= scr.position[0]) n.position = [n.position[0] + 260, n.position[1]];
    const step = clone(scr);
    Object.assign(step, { id: 'run-alert_jobs', name: STEP, notes: 'LinkedIn/Indeed/Drushim/AllJobs emails', position: [scr.position[0] - 260, scr.position[1]] });
    step.parameters.workflowId.value = aiId;
    p.nodes.push(step);
    p.connections['Run: resume skills'] = { main: [[{ node: STEP, type: 'main', index: 0 }]] };
    p.connections[STEP] = { main: [[{ node: 'Run: job screening', type: 'main', index: 0 }]] };
    await api('PUT', '/workflows/E01o2O7FK8tSzK3a', { name: p.name, nodes: p.nodes, connections: p.connections, settings: p.settings });
  }
  console.log(JSON.stringify({ intakeId, aiId }));
})().catch(e => { console.error(e.message); process.exit(1); });
