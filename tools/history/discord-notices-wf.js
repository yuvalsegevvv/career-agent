// Review fixes 2026-12-08: "Discord notices" workflow (sql/014) – new weekly plan + repeated-failure alerts.
//   - new workflow, nodes cloned from workflows/hot-job-alert.json (same shape: query → file → node script → mark → log)
//   - AI weekly plan: "Run: Discord notices" after "Log: success" → the plan is posted right after it is saved
//   - Catch-up check (every 10 min): "Notice waiting?" branch → failure alerts + retries of failed sends
// Idempotent (finds the workflow by name, skips nodes that already exist).
// usage (repo root): node tools/history/discord-notices-wf.js   then: node tools/export-workflows.js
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
const tpl = require(path.join(dir, 'workflows', 'hot-job-alert.json'));
const T = (name) => clone(tpl.nodes.find(n => n.name === name));
const link = (from, to) => ({ [from]: { main: [[{ node: to, type: 'main', index: 0 }]] } });
const PLAN_ID = 'orjGLRYOscOslVcL', CATCHUP_ID = 'KhokuMQmanoUnq6n';

function notices() {
  const trig = T('Called by pipeline'); trig.name = 'Called by weekly plan / catch-up check';
  const manual = T('Run manually');
  const q = T('Hot jobs waiting');
  Object.assign(q, { name: 'Notices waiting', notes: 'View notices_pending' });
  q.parameters.query = "SELECT coalesce(json_agg(json_build_object('kind', kind, 'ref', ref, 'payload', payload) ORDER BY at), '[]')::text AS input,\n       count(*)::int AS n\nFROM notices_pending;";
  const any = T('Any hot job?'); any.name = 'Anything to send?';
  const none = T('No hot job'); none.name = 'Nothing to send';
  const toFile = T('Input to file'); toFile.parameters.options.fileName = 'notices.json';
  const write = T('Write to /files/.ai'); write.parameters.fileName = '=/files/.ai/notices-{{ $execution.id }}.json';
  const send = T('Send to Discord');
  send.parameters.command = '=mkdir -p /files/.ai && cd /files/.ai && F=notices-{{ $execution.id }}.json && node /prompts/discord-notify.js $F; rm -f $F; exit 0';
  send.notes = 'node /prompts/discord-notify.js';
  const parse = T('Parse result');
  parse.parameters.jsCode = `// One JSON line from discord-notify.js. Only refs matching the view's format are used in SQL.
const ex = $input.first().json;
let r;
try { r = JSON.parse(String(ex.stdout || '').trim().split('\\n').pop()); }
catch (e) { r = { error: 'no result from discord-notify.js: ' + String(ex.stderr || e.message).slice(0, 300) }; }
const ok = (a) => (a || []).filter(x => /^(plan|fail):[a-z_0-9:]+$/.test(x));
const sent = ok(r.sent_refs), skipped = ok(r.skipped_refs), failed = r.failed || [];
const error = r.error || (failed.length ? failed.map(f => f.error).join(' | ').slice(0, 500) : null);
return [{ json: { result: r, sent: JSON.stringify(sent), skipped: JSON.stringify(skipped), handled: sent.length + skipped.length, error } }];`;
  const mark = T('Mark as alerted');
  Object.assign(mark, { name: 'Mark as handled', notes: 'Table discord_notices' });
  mark.parameters.query = "=INSERT INTO discord_notices (kind, ref, sent)\nSELECT n.kind, n.ref, n.ref IN (SELECT jsonb_array_elements_text('{{ $json.sent }}'::jsonb))\nFROM notices_pending n\nWHERE n.ref IN (SELECT jsonb_array_elements_text('{{ $json.sent }}'::jsonb) UNION SELECT jsonb_array_elements_text('{{ $json.skipped }}'::jsonb))\nON CONFLICT (kind, ref) DO NOTHING;";
  mark.alwaysOutputData = true;
  const log = T('Log: success');
  log.name = 'Log';
  log.parameters.columns.value = {
    task: 'discord_notice', status: "={{ $('Parse result').first().json.error ? 'failed' : 'success' }}",
    items: "={{ $('Parse result').first().json.handled }}", error: "={{ $('Parse result').first().json.error || '' }}",
    details: "={{ JSON.stringify($('Parse result').first().json.result) }}",
  };
  if (!log.parameters.columns.schema.some(c => c.id === 'error'))
    log.parameters.columns.schema.push({ id: 'error', displayName: 'error', required: false, defaultMatch: false, display: true, type: 'string', canBeUsedToMatch: true });
  const nodes = [trig, manual, q, any, none, toFile, write, send, parse, mark, log];
  nodes.forEach((n, i) => { n.id = 'notice-' + i; });
  const connections = {
    ...link(trig.name, q.name), ...link(manual.name, q.name), ...link(q.name, any.name),
    [any.name]: { main: [[{ node: toFile.name, type: 'main', index: 0 }], [{ node: none.name, type: 'main', index: 0 }]] },
    ...link(toFile.name, write.name), ...link(write.name, send.name), ...link(send.name, parse.name),
    ...link(parse.name, mark.name), ...link(mark.name, log.name),
  };
  return { name: 'Discord notices – new weekly plan + repeated failures (no AI)', nodes, connections,
           settings: { timezone: 'Asia/Jerusalem', executionOrder: 'v1' } };
}

const runNode = (id, notices_id, position) => ({
  id, name: 'Run: Discord notices', type: 'n8n-nodes-base.executeWorkflow', typeVersion: 1.2,
  executeOnce: true, alwaysOutputData: true, onError: 'continueRegularOutput', position, notesInFlow: true,
  parameters: { source: 'database', workflowId: { __rl: true, mode: 'id', value: notices_id }, mode: 'once', options: { waitForSubWorkflow: true } },
});
const put = (w) => api('PUT', `/workflows/${w.id}`, { name: w.name, nodes: w.nodes, connections: w.connections, settings: w.settings });

(async () => {
  const wf = notices();
  const list = await api('GET', '/workflows?limit=250');
  const found = list.data.find(w => w.name === wf.name);
  const id = found ? (await api('PUT', `/workflows/${found.id}`, wf), found.id) : (await api('POST', '/workflows', wf)).id;
  await api('POST', `/workflows/${id}/activate`);

  // weekly plan: post the plan right after it is saved
  const plan = await api('GET', `/workflows/${PLAN_ID}`);
  if (!plan.nodes.some(n => n.name === 'Run: Discord notices')) {
    const logOk = plan.nodes.find(n => n.name === 'Log: success');
    const n = runNode('plan-notice', id, [logOk.position[0] + 260, logOk.position[1]]);
    n.notes = 'Posts the new plan to Discord';
    plan.nodes.push(n);
    plan.connections['Log: success'] = { main: [[{ node: n.name, type: 'main', index: 0 }]] };
    await put(plan);
  }

  // catch-up check: every 10 min → failure alerts + retries
  const cu = await api('GET', `/workflows/${CATCHUP_ID}`);
  const q = cu.nodes.find(n => n.name === 'Missed a run?');
  if (!q.parameters.query.includes('run_notices')) {
    q.parameters.query = q.parameters.query.replace('AS run_reminder,',
      'AS run_reminder,\n       (SELECT count(*) > 0 FROM notices_pending) AS run_notices,');
  }
  if (!cu.nodes.some(n => n.name === 'Notice waiting?')) {
    const rem = cu.nodes.find(n => n.name === 'Reminder missed?');
    const iff = clone(rem);
    Object.assign(iff, { id: 'notice-if', name: 'Notice waiting?', position: [rem.position[0], rem.position[1] + 200] });
    iff.parameters.conditions.conditions[0].leftValue = "={{ $('Missed a run?').first().json.run_notices }}";
    iff.parameters.conditions.conditions[0].id = 'n';
    const run = runNode('notice-run', id, [iff.position[0] + 260, iff.position[1]]);
    run.notes = 'Failure alerts, retries';
    cu.nodes.push(iff, run);
    cu.connections['Missed a run?'].main[0].push({ node: iff.name, type: 'main', index: 0 });
    cu.connections[iff.name] = { main: [[{ node: run.name, type: 'main', index: 0 }], []] };
    await put(cu);
  }
  console.log(JSON.stringify({ noticesId: id }));
})().catch(e => { console.error(e.message); process.exit(1); });
