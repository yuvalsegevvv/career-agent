// "Discord reminders" workflow (Mon & Wed 10:00; manual = always if unfinished; called by the catch-up check)
// + a "Reminder missed?" branch in the catch-up check. Idempotent. usage: node remind-wf.js <projectDir>
const fs = require('fs'), path = require('path');
const [dir] = process.argv.slice(2);
const env = Object.fromEntries(fs.readFileSync(path.join(dir, '.env'), 'utf8').split(/\r?\n/)
  .filter(l => /^\s*[A-Z0-9_]+\s*=/.test(l)).map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^['"]|['"]$/g, '')]; }));
const H = { 'X-N8N-API-KEY': env.N8N_API_KEY, 'Content-Type': 'application/json' };
const API = 'http://localhost:5678/api/v1/workflows';
const CATCHUP = 'KhokuMQmanoUnq6n';
const CRED = { postgres: { id: 'rcgjFnuTerT36c55', name: 'Postgres – career DB' } };
const api = async (method, url, body) => {
  const r = await fetch(url, { method, headers: H, body: body && JSON.stringify(body) });
  const j = await r.json(); if (!r.ok) throw new Error(`${method} ${url} → ${r.status} ${JSON.stringify(j).slice(0, 300)}`); return j;
};
const col = (id, type) => ({ id, displayName: id, required: false, defaultMatch: false, display: true, type, canBeUsedToMatch: true });
const log = (id, name, status, pos, extra) => ({ id, name, type: 'n8n-nodes-base.postgres', typeVersion: 2.6, executeOnce: true, position: pos, credentials: CRED,
  parameters: { schema: { __rl: true, mode: 'name', value: 'public' }, table: { __rl: true, mode: 'name', value: 'automation_runs' },
    columns: { mappingMode: 'defineBelow', matchingColumns: [],
      value: { task: 'discord_reminder', status, details: '={{ JSON.stringify($json.result) }}', ...extra },
      schema: [col('task', 'string'), col('status', 'string'), col('items', 'number'), col('details', 'object'), col('error', 'string')] },
    options: {} } });
const bool = (id, expr) => ({ options: {}, conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
  combinator: 'and', conditions: [{ id, leftValue: expr, rightValue: true, operator: { type: 'boolean', operation: 'true', singleValue: true } }] } });

(async () => {
  const nodes = [
    { id: 'note', name: 'About this workflow', type: 'n8n-nodes-base.stickyNote', typeVersion: 1, position: [-40, -260],
      parameters: { width: 760, height: 200, color: 4, content:
        '## Discord reminders – unfinished weekly-plan items\n' +
        '**Monday 10:00**: only if at most half of the checkpoints (quest steps, criteria, readings, videos) are ticked.\n' +
        '**Wednesday 10:00**: if anything is still open. Missed (PC off)? The catch-up check sends it once, same day.\n' +
        '**Run manually** = send now if anything is open. Decision + message: `/prompts/discord-remind.js`; ' +
        'webhook URL: `DISCORD_WEBHOOK_URL` in `.env`. No AI.' } },
    { id: 'sched', name: 'Mon & Wed 10:00', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: [0, 0],
      parameters: { rule: { interval: [{ field: 'cronExpression', expression: '0 10 * * 1,3' }] } } },
    { id: 'manual', name: 'Run manually', type: 'n8n-nodes-base.manualTrigger', typeVersion: 1, position: [0, 200], parameters: {} },
    { id: 'called', name: 'Called by catch-up check', type: 'n8n-nodes-base.executeWorkflowTrigger', typeVersion: 1.1, position: [0, 400],
      parameters: { inputSource: 'passthrough' } },
    { id: 'get', name: "This week's plan + ticks", type: 'n8n-nodes-base.postgres', typeVersion: 2.6, executeOnce: true, position: [260, 200],
      credentials: CRED, parameters: { operation: 'executeQuery', options: {}, query: 'SELECT row_to_json(r)::text AS input FROM reminder_input r;' } },
    { id: 'tofile', name: 'Input to file', type: 'n8n-nodes-base.convertToFile', typeVersion: 1.1, position: [520, 200],
      parameters: { operation: 'toText', sourceProperty: 'input', binaryPropertyName: 'data', options: { fileName: 'remind.json', encoding: 'utf8' } } },
    { id: 'write', name: 'Write to /files/.ai', type: 'n8n-nodes-base.readWriteFile', typeVersion: 1, position: [780, 200],
      parameters: { operation: 'write', fileName: '=/files/.ai/remind-{{ $execution.id }}.json', dataPropertyName: 'data', options: {} } },
    { id: 'send', name: 'Decide + send to Discord', type: 'n8n-nodes-base.executeCommand', typeVersion: 1, position: [1040, 200],
      parameters: { command: "=cd /files/.ai && F=remind-{{ $execution.id }}.json && node /prompts/discord-remind.js $F {{ $('Run manually').isExecuted ? '--force' : '' }}; rm -f $F; exit 0" } },
    { id: 'parse', name: 'Parse result', type: 'n8n-nodes-base.code', typeVersion: 2, position: [1300, 200],
      parameters: { jsCode:
        "const ex = $input.first().json;\nlet result;\ntry { result = JSON.parse(String(ex.stdout || '').trim().split('\\n').pop()); }\n" +
        "catch (e) { result = { sent: false, error: 'no result from discord-remind.js: ' + String(ex.stderr || e.message).slice(0, 300) }; }\n" +
        "return [{ json: { ok: !result.error, result } }];" } },
    { id: 'ok', name: 'OK?', type: 'n8n-nodes-base.if', typeVersion: 2.2, position: [1560, 200], parameters: bool('ok', '={{ $json.ok }}') },
    log('logok', 'Log: success (sent or not needed)', 'success', [1820, 100], { items: '={{ $json.result.sent ? 1 : 0 }}' }),
    log('logfail', 'Log: failed (retried hourly today)', 'failed', [1820, 300], { error: '={{ $json.result.error }}' }),
  ];
  const c = (to) => ({ main: [[{ node: to, type: 'main', index: 0 }]] });
  const connections = {
    'Mon & Wed 10:00': c("This week's plan + ticks"), 'Run manually': c("This week's plan + ticks"), 'Called by catch-up check': c("This week's plan + ticks"),
    "This week's plan + ticks": c('Input to file'), 'Input to file': c('Write to /files/.ai'), 'Write to /files/.ai': c('Decide + send to Discord'),
    'Decide + send to Discord': c('Parse result'), 'Parse result': c('OK?'),
    'OK?': { main: [[{ node: 'Log: success (sent or not needed)', type: 'main', index: 0 }], [{ node: 'Log: failed (retried hourly today)', type: 'main', index: 0 }]] },
  };
  const body = { name: 'Discord reminders – unfinished weekly plan (Mon & Wed 10:00)', nodes, connections,
                 settings: { timezone: 'Asia/Jerusalem', executionOrder: 'v1' } };
  const list = await api('GET', `${API}?limit=100`);
  const existing = list.data.find(w => w.name.startsWith('Discord reminders'));
  const out = existing ? await api('PUT', `${API}/${existing.id}`, body) : await api('POST', API, body);
  console.log('reminder workflow', out.id, existing ? 'updated' : 'created (inactive)');

  // catch-up check: parallel "Reminder missed?" branch
  const w = await api('GET', `${API}/${CATCHUP}`);
  const q = w.nodes.find(n => n.name === 'Missed a run?');
  q.parameters.query = 'SELECT pipeline_missed AND NOT pipeline_running AS run_pipeline,\n' +
    '       NOT pipeline_missed AND NOT pipeline_running AND plan_due AS run_plan,\n' +
    '       (SELECT coalesce(bool_or(missed), false) FROM reminder_missed) AS run_reminder,\n' +
    '       last_pipeline_slot, last_scan, plan_slot\nFROM missed_runs;';
  w.nodes = w.nodes.filter(n => !['Reminder missed?', 'Run: Discord reminder'].includes(n.name));
  w.nodes.push({ id: 'if-rem', name: 'Reminder missed?', type: 'n8n-nodes-base.if', typeVersion: 2.2, position: [520, 480],
                 parameters: bool('r', "={{ $('Missed a run?').first().json.run_reminder }}") });
  w.nodes.push({ id: 'run-rem', name: 'Run: Discord reminder', type: 'n8n-nodes-base.executeWorkflow', typeVersion: 1.2, position: [780, 460],
    executeOnce: true, alwaysOutputData: true, onError: 'continueRegularOutput',
    parameters: { source: 'database', workflowId: { __rl: true, mode: 'id', value: out.id }, mode: 'once', options: { waitForSubWorkflow: true } } });
  w.connections['Missed a run?'] = { main: [[{ node: 'Pipeline slot missed?', type: 'main', index: 0 }, { node: 'Reminder missed?', type: 'main', index: 0 }]] };
  w.connections['Reminder missed?'] = { main: [[{ node: 'Run: Discord reminder', type: 'main', index: 0 }], []] };
  const note = w.nodes.find(n => n.type === 'n8n-nodes-base.stickyNote');
  if (!note.parameters.content.includes('Discord')) { note.parameters.content += '\nAlso sends a missed Mon/Wed 10:00 Discord reminder (same day only).'; note.parameters.height = 200; }
  await api('PUT', `${API}/${CATCHUP}`, { name: w.name, nodes: w.nodes, connections: w.connections, settings: w.settings });
  console.log('catch-up check: added reminder branch');
})().catch(e => { console.error(e.message); process.exit(1); });
