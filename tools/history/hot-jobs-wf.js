// "Hot job alert" workflow (user request 2026-12-07): after the job-skills step, relevant jobs that match the resume
// unusually well (view hot_jobs_pending, sql/010) → one Discord message (@everyone), each job alerted once.
// Also inserts "Run: hot job alert" into the Career pipeline after "Run: job skills". Idempotent.
// usage (repo root): node tools/history/hot-jobs-wf.js
const fs = require('fs'), path = require('path');
const dir = path.join(__dirname, '..', '..');
const env = Object.fromEntries(fs.readFileSync(path.join(dir, '.env'), 'utf8').split(/\r?\n/)
  .filter(l => /^\s*[A-Z0-9_]+\s*=/.test(l)).map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^['"]|['"]$/g, '')]; }));
const H = { 'X-N8N-API-KEY': env.N8N_API_KEY, 'Content-Type': 'application/json' };
const API = `http://localhost:${env.N8N_PORT || 5678}/api/v1/workflows`;
const PIPELINE = 'E01o2O7FK8tSzK3a';
const NAME = 'Hot job alert – Discord ping for a great resume match (no AI)';
const CRED = { postgres: { id: 'rcgjFnuTerT36c55', name: 'Postgres – career DB' } };
const api = async (method, url, body) => {
  const r = await fetch(url, { method, headers: H, body: body && JSON.stringify(body) });
  const j = await r.json(); if (!r.ok) throw new Error(`${method} ${url} → ${r.status} ${JSON.stringify(j).slice(0, 300)}`); return j;
};
const col = (id, type) => ({ id, displayName: id, required: false, defaultMatch: false, display: true, type, canBeUsedToMatch: true });
const log = (id, name, status, pos, extra) => ({ id, name, type: 'n8n-nodes-base.postgres', typeVersion: 2.6, executeOnce: true, position: pos, credentials: CRED,
  parameters: { schema: { __rl: true, mode: 'name', value: 'public' }, table: { __rl: true, mode: 'name', value: 'automation_runs' },
    columns: { mappingMode: 'defineBelow', matchingColumns: [],
      value: { task: 'hot_job_alert', status, details: "={{ JSON.stringify($('Parse result').first().json.result) }}", ...extra },
      schema: [col('task', 'string'), col('status', 'string'), col('items', 'number'), col('details', 'object'), col('error', 'string')] },
    options: {} } });
const cond = (id, expr, op) => ({ options: {}, conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
  combinator: 'and', conditions: [{ id, leftValue: expr, rightValue: op.right, operator: op.operator }] } });
const isTrue = { right: true, operator: { type: 'boolean', operation: 'true', singleValue: true } };

(async () => {
  const nodes = [
    { id: 'called', name: 'Called by pipeline', type: 'n8n-nodes-base.executeWorkflowTrigger', typeVersion: 1.1, position: [0, 100],
      parameters: { inputSource: 'passthrough' } },
    { id: 'manual', name: 'Run manually', type: 'n8n-nodes-base.manualTrigger', typeVersion: 1, position: [0, 300], parameters: {} },
    { id: 'get', name: 'Hot jobs waiting', type: 'n8n-nodes-base.postgres', typeVersion: 2.6, executeOnce: true, position: [260, 200],
      credentials: CRED, parameters: { operation: 'executeQuery', options: {},
        query: "SELECT coalesce(json_agg(h), '[]')::text AS input, count(*)::int AS n FROM hot_jobs_pending h;" } },
    { id: 'any', name: 'Any hot job?', type: 'n8n-nodes-base.if', typeVersion: 2.2, position: [520, 200],
      parameters: cond('any', '={{ $json.n > 0 }}', isTrue) },
    { id: 'none', name: 'No hot job', type: 'n8n-nodes-base.noOp', typeVersion: 1, position: [780, 420], parameters: {} },
    { id: 'tofile', name: 'Input to file', type: 'n8n-nodes-base.convertToFile', typeVersion: 1.1, position: [780, 120],
      parameters: { operation: 'toText', sourceProperty: 'input', binaryPropertyName: 'data', options: { fileName: 'hot.json', encoding: 'utf8' } } },
    { id: 'write', name: 'Write to /files/.ai', type: 'n8n-nodes-base.readWriteFile', typeVersion: 1, position: [1040, 120],
      parameters: { operation: 'write', fileName: '=/files/.ai/hot-{{ $execution.id }}.json', dataPropertyName: 'data', options: {} } },
    { id: 'send', name: 'Send to Discord', type: 'n8n-nodes-base.executeCommand', typeVersion: 1, position: [1300, 120],
      parameters: { command: '=mkdir -p /files/.ai && cd /files/.ai && F=hot-{{ $execution.id }}.json && node /prompts/discord-hot-jobs.js $F; rm -f $F; exit 0' } },
    { id: 'parse', name: 'Parse result', type: 'n8n-nodes-base.code', typeVersion: 2, position: [1560, 120],
      parameters: { jsCode:
        "const ex = $input.first().json;\nlet result;\n" +
        "try { result = JSON.parse(String(ex.stdout || '').trim().split('\\n').pop()); }\n" +
        "catch (e) { result = { sent: false, job_ids: [], error: 'no result from discord-hot-jobs.js: ' + String(ex.stderr || e.message).slice(0, 300) }; }\n" +
        "const ids = (result.job_ids || []).map(Number).filter(Number.isInteger);\n" +
        "return [{ json: { ok: !result.error, result, ids: '{' + ids.join(',') + '}' } }];" } },
    { id: 'ok', name: 'OK?', type: 'n8n-nodes-base.if', typeVersion: 2.2, position: [1820, 120], parameters: cond('ok', '={{ $json.ok }}', isTrue) },
    { id: 'mark', name: 'Mark as alerted', type: 'n8n-nodes-base.postgres', typeVersion: 2.6, executeOnce: true, position: [2080, 20], credentials: CRED,
      parameters: { operation: 'executeQuery', options: {},
        query: "=INSERT INTO hot_job_alerts (job_id, score, sent)\nSELECT h.id, h.score, {{ $json.result.sent ? 'true' : 'false' }}\n" +
               "FROM hot_jobs_pending h WHERE h.id = ANY('{{ $json.ids }}'::bigint[])\nON CONFLICT (job_id) DO NOTHING;" } },
    log('logok', 'Log: success', 'success', [2340, 20], { items: "={{ $('Parse result').first().json.result.sent ? $('Parse result').first().json.result.job_ids.length : 0 }}" }),
    log('logfail', 'Log: failed (retried next run)', 'failed', [2080, 300], { error: "={{ $('Parse result').first().json.result.error }}" }),
  ];
  const c = (...t) => ({ main: t.map(x => (Array.isArray(x) ? x : [x]).filter(Boolean).map(node => ({ node, type: 'main', index: 0 }))) });
  const connections = {
    'Called by pipeline': c('Hot jobs waiting'), 'Run manually': c('Hot jobs waiting'),
    'Hot jobs waiting': c('Any hot job?'), 'Any hot job?': c('Input to file', 'No hot job'),
    'Input to file': c('Write to /files/.ai'), 'Write to /files/.ai': c('Send to Discord'), 'Send to Discord': c('Parse result'),
    'Parse result': c('OK?'), 'OK?': c('Mark as alerted', 'Log: failed (retried next run)'), 'Mark as alerted': c('Log: success'),
  };
  const body = { name: NAME, nodes, connections, settings: { timezone: 'Asia/Jerusalem', executionOrder: 'v1' } };
  const list = await api('GET', `${API}?limit=250`);
  const existing = list.data.find(w => w.name === NAME);
  const wf = existing ? await api('PUT', `${API}/${existing.id}`, body) : await api('POST', API, body);
  await api('POST', `${API}/${wf.id}/activate`);
  console.log('hot job workflow', wf.id);

  // pipeline: Run: job skills → Run: hot job alert → Run: skill ease
  const p = await api('GET', `${API}/${PIPELINE}`);
  if (!p.nodes.some(n => n.name === 'Run: hot job alert')) {
    const skills = p.nodes.find(n => n.name === 'Run: job skills');
    for (const n of p.nodes) if (n.type !== 'n8n-nodes-base.stickyNote' && n.position[0] > skills.position[0] && n.position[1] >= 100) n.position = [n.position[0] + 260, n.position[1]];
    p.nodes.push({ ...JSON.parse(JSON.stringify(skills)), id: 'run-hot_job_alert', name: 'Run: hot job alert',
      position: [skills.position[0] + 260, skills.position[1]],
      parameters: { ...skills.parameters, workflowId: { __rl: true, mode: 'id', value: wf.id } } });
    p.connections['Run: hot job alert'] = p.connections['Run: job skills'];
    p.connections['Run: job skills'] = { main: [[{ node: 'Run: hot job alert', type: 'main', index: 0 }]] };
  }
  await api('PUT', `${API}/${PIPELINE}`, { name: p.name, nodes: p.nodes, connections: p.connections, settings: p.settings });
  console.log('pipeline updated');
})().catch(e => { console.error(e.message); process.exit(1); });
