// "Catch-up check" workflow: n8n start + every 10 min (minutes 5,15,…,55), database only.
// missed_runs (sql/008) → pipeline missed? run it once : plan due? run the weekly plan : nothing.
// Successful checks are not saved (no clutter in Executions). Also gives the pipeline a "Called by catch-up" trigger.
// Idempotent. usage: node catchup.js <projectDir>
const fs = require('fs'), path = require('path');
const [dir] = process.argv.slice(2);
const env = Object.fromEntries(fs.readFileSync(path.join(dir, '.env'), 'utf8').split(/\r?\n/)
  .filter(l => /^\s*[A-Z0-9_]+\s*=/.test(l)).map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^['"]|['"]$/g, '')]; }));
const H = { 'X-N8N-API-KEY': env.N8N_API_KEY, 'Content-Type': 'application/json' };
const API = 'http://localhost:5678/api/v1/workflows';
const PIPELINE = 'E01o2O7FK8tSzK3a', PLAN = 'orjGLRYOscOslVcL';
const CRED = { postgres: { id: 'rcgjFnuTerT36c55', name: 'Postgres – career DB' } };
const api = async (method, url, body) => {
  const r = await fetch(url, { method, headers: H, body: body && JSON.stringify(body) });
  const j = await r.json(); if (!r.ok) throw new Error(`${method} ${url} → ${r.status} ${JSON.stringify(j).slice(0, 300)}`); return j;
};
const bool = (id, expr) => ({ options: {}, conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
  combinator: 'and', conditions: [{ id, leftValue: expr, rightValue: true, operator: { type: 'boolean', operation: 'true', singleValue: true } }] } });
const exec = (id, name, wf, pos) => ({ id, name, type: 'n8n-nodes-base.executeWorkflow', typeVersion: 1.2, position: pos,
  executeOnce: true, alwaysOutputData: true, onError: 'continueRegularOutput',
  parameters: { source: 'database', workflowId: { __rl: true, mode: 'id', value: wf }, mode: 'once', options: { waitForSubWorkflow: true } } });

(async () => {
  // 1. pipeline: add "Called by catch-up check" → Log: started (scan runs, since the website webhook is not involved)
  const p = await api('GET', `${API}/${PIPELINE}`);
  const CALLED = 'Called by catch-up check';
  p.nodes = p.nodes.filter(n => n.name !== CALLED);
  p.nodes.push({ id: 'called-catchup', name: CALLED, type: 'n8n-nodes-base.executeWorkflowTrigger', typeVersion: 1.1,
                 position: [0, 600], parameters: { inputSource: 'passthrough' } });
  p.connections[CALLED] = { main: [[{ node: 'Log: started', type: 'main', index: 0 }]] };
  const note = p.nodes.find(n => n.type === 'n8n-nodes-base.stickyNote');
  if (note && !note.parameters.content.includes('Missed a slot')) {
    note.parameters.content += '\n**Missed a slot** (PC off/asleep, Docker down)? The "Catch-up check" workflow runs this once as soon as n8n is up again.';
    note.parameters.height = 230;
  }
  await api('PUT', `${API}/${PIPELINE}`, { name: p.name, nodes: p.nodes, connections: p.connections, settings: p.settings });
  console.log('pipeline: added', CALLED);

  // 2. the catch-up workflow
  const nodes = [
    { id: 'note', name: 'About this workflow', type: 'n8n-nodes-base.stickyNote', typeVersion: 1, position: [-40, -240],
      parameters: { width: 700, height: 180, color: 4, content:
        '## Catch-up check\nRuns when n8n starts and every 10 minutes. **Database only – no Claude.**\n' +
        'If the last Sun–Thu 10:30/16:00 pipeline slot was missed (PC off/asleep, Docker down), runs the pipeline **once** ' +
        '(several missed slots = one run). If only the Friday plan was missed, runs the weekly plan.\n' +
        'Successful checks are not saved, so Executions only shows the real runs.' } },
    { id: 'every10', name: 'Every 10 min (:05, :15 …)', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: [0, 0],
      parameters: { rule: { interval: [{ field: 'cronExpression', expression: '5-55/10 * * * *' }] } } },
    { id: 'started', name: 'n8n started', type: 'n8n-nodes-base.n8nTrigger', typeVersion: 1, position: [0, 200], parameters: { events: ['init'] } },
    { id: 'manual', name: 'Run manually', type: 'n8n-nodes-base.manualTrigger', typeVersion: 1, position: [0, 400], parameters: {} },
    { id: 'check', name: 'Missed a run?', type: 'n8n-nodes-base.postgres', typeVersion: 2.6, position: [260, 200], executeOnce: true,
      credentials: CRED, parameters: { operation: 'executeQuery', options: {},
        query: 'SELECT pipeline_missed AND NOT pipeline_running AS run_pipeline,\n       NOT pipeline_missed AND NOT pipeline_running AND plan_due AS run_plan,\n       last_pipeline_slot, last_scan, plan_slot\nFROM missed_runs;' } },
    { id: 'if-pipe', name: 'Pipeline slot missed?', type: 'n8n-nodes-base.if', typeVersion: 2.2, position: [520, 200],
      parameters: bool('p', '={{ $json.run_pipeline }}') },
    exec('run-pipe', 'Run: Career pipeline (once)', PIPELINE, [780, 100]),
    { id: 'if-plan', name: 'Weekly plan missed?', type: 'n8n-nodes-base.if', typeVersion: 2.2, position: [780, 300],
      parameters: bool('w', "={{ $('Missed a run?').first().json.run_plan }}") },
    exec('run-plan', 'Run: weekly plan', PLAN, [1040, 260]),
    { id: 'nothing', name: 'Nothing missed', type: 'n8n-nodes-base.noOp', typeVersion: 1, position: [1040, 420], parameters: {} },
  ];
  const connections = {
    'Every 10 min (:05, :15 …)': { main: [[{ node: 'Missed a run?', type: 'main', index: 0 }]] },
    'n8n started': { main: [[{ node: 'Missed a run?', type: 'main', index: 0 }]] },
    'Run manually': { main: [[{ node: 'Missed a run?', type: 'main', index: 0 }]] },
    'Missed a run?': { main: [[{ node: 'Pipeline slot missed?', type: 'main', index: 0 }]] },
    'Pipeline slot missed?': { main: [[{ node: 'Run: Career pipeline (once)', type: 'main', index: 0 }], [{ node: 'Weekly plan missed?', type: 'main', index: 0 }]] },
    'Weekly plan missed?': { main: [[{ node: 'Run: weekly plan', type: 'main', index: 0 }], [{ node: 'Nothing missed', type: 'main', index: 0 }]] },
  };
  const body = { name: 'Catch-up check – runs a missed pipeline slot / Friday plan once (no AI itself)', nodes, connections,
    settings: { timezone: 'Asia/Jerusalem', executionOrder: 'v1', saveDataSuccessExecution: 'none', saveDataErrorExecution: 'all', saveManualExecutions: true } };
  const list = await api('GET', `${API}?limit=100`);
  const existing = list.data.find(w => w.name.startsWith('Catch-up check'));
  const out = existing ? await api('PUT', `${API}/${existing.id}`, body) : await api('POST', API, body);
  console.log('catch-up workflow', out.id, existing ? 'updated' : 'created (inactive – activate after the test)');
})().catch(e => { console.error(e.message); process.exit(1); });
