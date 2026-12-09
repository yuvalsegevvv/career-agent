// Replaces the hourly schedules with one event-driven "Career pipeline" (decided with the user 2026-12-06):
//   Sun–Thu 10:30 & 16:00: job scan → resume check → screening → job skills → skill ease → weekly plan (if due)
//   Webhook career/run/ai-chain (website, after "Add a job" / resume upload): same chain without the scan
//   Weekly plan also keeps its own Friday 08:00 schedule.
// Sub-workflows get a "Called by pipeline" (Execute Workflow Trigger) node instead of their hourly schedule.
// Idempotent. usage: node pipeline.js <projectDir>
const fs = require('fs'), path = require('path');
const [projectDir] = process.argv.slice(2);
const env = Object.fromEntries(fs.readFileSync(path.join(projectDir, '.env'), 'utf8').split(/\r?\n/)
  .filter(l => /^\s*[A-Z0-9_]+\s*=/.test(l)).map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^['"]|['"]$/g, '')]; }));
const H = { 'X-N8N-API-KEY': env.N8N_API_KEY, 'Content-Type': 'application/json' };
const API = 'http://localhost:5678/api/v1/workflows';
const CRED = { postgres: { id: 'rcgjFnuTerT36c55', name: 'Postgres – career DB' } };
const CALLED = 'Called by pipeline';

const SUBS = {
  '3DtG5rP2K7tA7L8e': { task: 'job_intake', name: 'Job intake – public job boards (run by the Career pipeline)' },
  ukyhRn9f9R994xfq: { task: 'resume_skills', name: 'AI resume skills – only a new/changed resume calls Claude (Haiku low)' },
  aNdo8YyWTap1asdO: { task: 'job_screening', name: 'AI job screening – unscreened jobs (Haiku low)' },
  PMvwSb6DxUhVHUwh: { task: 'job_skills', name: 'AI job skill extraction – screened dev jobs (Haiku low)' },
  fSUhhG7GEbvXMZhw: { task: 'skill_ease', name: 'AI skill ease – unrated skills (Haiku low)' },
  orjGLRYOscOslVcL: { task: 'weekly_plan', name: 'AI weekly plan – Fri 08:00, or the next pipeline run if missed (Sonnet medium)' },
};
const ORDER = ['3DtG5rP2K7tA7L8e', 'ukyhRn9f9R994xfq', 'aNdo8YyWTap1asdO', 'PMvwSb6DxUhVHUwh', 'fSUhhG7GEbvXMZhw', 'orjGLRYOscOslVcL'];
const LABEL = {
  '3DtG5rP2K7tA7L8e': 'Run: job intake (scan)', ukyhRn9f9R994xfq: 'Run: resume skills', aNdo8YyWTap1asdO: 'Run: job screening',
  PMvwSb6DxUhVHUwh: 'Run: job skills', fSUhhG7GEbvXMZhw: 'Run: skill ease', orjGLRYOscOslVcL: 'Run: weekly plan (if due)',
};

async function api(method, url, body) {
  const r = await fetch(url, { method, headers: H, body: body && JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(`${method} ${url} → ${r.status} ${JSON.stringify(j).slice(0, 300)}`);
  return j;
}

async function updateSub(id) {
  const { task, name } = SUBS[id];
  const w = await api('GET', `${API}/${id}`);
  const sched = w.nodes.find(n => n.type === 'n8n-nodes-base.scheduleTrigger' && n.name !== 'Friday 08:00');
  const manual = w.nodes.find(n => n.name === 'Run manually');
  const target = JSON.parse(JSON.stringify(w.connections['Run manually']));
  const pos = sched ? sched.position : [manual.position[0], manual.position[1] - 200];
  if (sched) { w.nodes = w.nodes.filter(n => n !== sched); delete w.connections[sched.name]; }
  w.nodes = w.nodes.filter(n => n.name !== CALLED);
  w.nodes.push({ id: `${task}-called`, name: CALLED, type: 'n8n-nodes-base.executeWorkflowTrigger', typeVersion: 1.1,
                 position: pos, parameters: { inputSource: 'passthrough' } });
  w.connections[CALLED] = target;

  if (task === 'job_intake') {
    const gate = w.nodes.find(n => n.name === 'Due (or manual)?');
    gate.parameters.conditions.conditions[0].leftValue = `={{ $json.should_run || $('Run manually').isExecuted || $('${CALLED}').isExecuted }}`;
  }
  if (task === 'weekly_plan') {
    w.nodes = w.nodes.filter(n => n.name !== 'Friday 08:00');
    w.nodes.push({ id: 'weekly-plan-friday', name: 'Friday 08:00', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2,
                   position: [pos[0], pos[1] - 200], parameters: { rule: { interval: [{ field: 'cronExpression', expression: '0 8 * * 5' }] } } });
    w.connections['Friday 08:00'] = JSON.parse(JSON.stringify(target));
    // End with an item when no plan is due, so the pipeline's next step ("Log: finished") still runs.
    const gate = w.nodes.find(n => n.name === 'Due (or run manually)?');
    w.nodes = w.nodes.filter(n => n.name !== 'Not due – nothing to do');
    w.nodes.push({ id: 'weekly-plan-not-due', name: 'Not due – nothing to do', type: 'n8n-nodes-base.noOp', typeVersion: 1,
                   position: [gate.position[0] + 260, gate.position[1] + 200], parameters: {} });
    w.connections[gate.name].main[1] = [{ node: 'Not due – nothing to do', type: 'main', index: 0 }];
  }
  await api('PUT', `${API}/${id}`, { name, nodes: w.nodes, connections: w.connections, settings: w.settings });
  console.log(task.padEnd(14), 'schedule removed:', sched?.name ?? '(none)', '→', name);
}

function buildPipeline() {
  const nodes = [], connections = {};
  const add = (n) => { nodes.push(n); return n.name; };
  const link = (from, to, out = 0) => {
    connections[from] ??= { main: [] };
    while (connections[from].main.length <= out) connections[from].main.push([]);
    connections[from].main[out].push({ node: to, type: 'main', index: 0 });
  };
  const pg = (name, query, pos) => ({ id: name.toLowerCase().replace(/\W+/g, '-'), name, type: 'n8n-nodes-base.postgres', typeVersion: 2.6,
    executeOnce: true, alwaysOutputData: true, position: pos, credentials: CRED,
    parameters: { operation: 'executeQuery', query, options: {} } });

  add({ id: 'note', name: 'About this workflow', type: 'n8n-nodes-base.stickyNote', typeVersion: 1, position: [-40, -260],
    parameters: { width: 760, height: 200, color: 4, content:
      '## Career pipeline\n' +
      '**Sun–Thu 10:30 & 16:00** (when HR posts jobs): scan the public job boards, then run every AI step once, in order.\n' +
      'Each step only calls Claude if it has waiting work (new jobs, new skills, changed resume, missing plan) – otherwise it costs nothing.\n' +
      'If Claude fails (e.g. usage limit), the work stays waiting and the next run picks it up.\n' +
      '**Website** (Add a job, resume upload) starts the same chain *without* the scan via the webhook.' } });

  const sched = add({ id: 'slots', name: 'Sun–Thu 10:30 & 16:00', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: [0, 0],
    parameters: { rule: { interval: [{ field: 'cronExpression', expression: '30 10,16 * * 0-4' }] } } });
  const manual = add({ id: 'manual', name: 'Run manually', type: 'n8n-nodes-base.manualTrigger', typeVersion: 1, position: [0, 200], parameters: {} });
  const hook = add({ id: 'hook', name: 'Webhook: AI steps only (website)', type: 'n8n-nodes-base.webhook', typeVersion: 2, position: [0, 400],
    webhookId: 'career-run-ai-chain',
    parameters: { httpMethod: 'POST', path: 'career/run/ai-chain', responseMode: 'lastNode', responseData: 'noData', options: {} } });

  const start = add(pg('Log: started',
    `=INSERT INTO automation_runs (task, status, details)
VALUES ('pipeline', 'started', jsonb_build_object('scan', {{ !$('Webhook: AI steps only (website)').isExecuted }}))
RETURNING id;`, [260, 200]));
  [sched, manual, hook].forEach((t) => link(t, start));

  const scan = add({ id: 'scan-if', name: 'Scan job boards?', type: 'n8n-nodes-base.if', typeVersion: 2.2, position: [520, 200],
    parameters: { options: {}, conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 }, combinator: 'and',
      conditions: [{ id: 'scan', leftValue: "={{ !$('Webhook: AI steps only (website)').isExecuted }}", rightValue: true,
                     operator: { type: 'boolean', operation: 'true', singleValue: true } }] } } });
  link(start, scan);

  let prev = null, x = 780;
  for (const id of ORDER) {
    const name = add({ id: `run-${SUBS[id].task}`, name: LABEL[id], type: 'n8n-nodes-base.executeWorkflow', typeVersion: 1.2,
      position: [x, id === ORDER[0] ? 80 : 200], executeOnce: true, alwaysOutputData: true, onError: 'continueRegularOutput',
      parameters: { source: 'database', workflowId: { __rl: true, mode: 'id', value: id }, mode: 'once', options: { waitForSubWorkflow: true } } });
    if (!prev) link(scan, name, 0);
    else link(prev, name);
    if (id === ORDER[1]) link(scan, name, 1);            // website: skip the scan, start at the resume check
    prev = name; x += 260;
  }
  const done = add(pg('Log: finished',
    `=INSERT INTO automation_runs (task, status, details)
VALUES ('pipeline', 'success', jsonb_build_object('scan', {{ !$('Webhook: AI steps only (website)').isExecuted }}))
RETURNING id;`, [x, 200]));
  link(prev, done);
  return { name: 'Career pipeline – Sun–Thu 10:30 & 16:00 (job scan → AI steps)', nodes, connections,
           settings: { timezone: 'Asia/Jerusalem', executionOrder: 'v1' } };
}

(async () => {
  for (const id of ORDER) await updateSub(id);
  const body = buildPipeline();
  const list = await api('GET', `${API}?limit=100`);
  const existing = list.data.find(w => w.name.startsWith('Career pipeline'));
  const out = existing ? await api('PUT', `${API}/${existing.id}`, body) : await api('POST', API, body);
  const act = await api('POST', `${API}/${out.id}/activate`);
  console.log('pipeline', out.id, 'active=' + act.active);
})().catch(e => { console.error(e.message); process.exit(1); });
