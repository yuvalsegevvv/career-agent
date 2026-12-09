// Builds the "AI job screening" workflow: hourly, takes the backlog (jobs without a job_screening row),
// one claude -p batch (Haiku, low effort). Any failure (usage limit, not logged in, bad output) writes nothing
// to job_screening, so the jobs stay in the backlog and are retried next hour.
// usage: node build-screen.js <projectDir> [workflowId]
const fs = require('fs'), path = require('path');
const [projectDir, existingId] = process.argv.slice(2);
const env = Object.fromEntries(fs.readFileSync(path.join(projectDir, '.env'), 'utf8').split(/\r?\n/)
  .filter(l => /^\s*[A-Z0-9_]+\s*=/.test(l)).map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^['"]|['"]$/g, '')]; }));
const PG = { postgres: { id: 'rcgjFnuTerT36c55', name: 'Postgres – career DB' } };
const col = (id, type = 'string') => ({ id, displayName: id, required: false, defaultMatch: false, display: true, type, canBeUsedToMatch: true });
const BATCH = 40;

const BUILD_PROMPT = `// One prompt for the whole batch (saves Pro usage: one call instead of one per job).
const jobs = $input.all().map(i => i.json);
const ids = jobs.map(j => String(j.id));
const prompt = 'Screen these ' + jobs.length + ' job posts. Return one result per id.\\n\\n' + jobs.map(j =>
  '### ' + j.id + '\\nCompany: ' + j.company + '\\nTitle: ' + j.title + '\\nLocation: ' + j.location +
  '\\nDescription:\\n' + (j.description || '')).join('\\n\\n');
return [{ json: { prompt, ids, count: jobs.length } }];`;

const PARSE = `// Turn claude's JSON into rows. Anything unexpected = failed run; nothing is saved, jobs stay pending.
const ex = $input.first().json;
const ids = $('Build one batch prompt').first().json.ids;
let ok = false, error = null, rows = [], usage = null;
try {
  if (ex.error) throw new Error(typeof ex.error === 'string' ? ex.error : (ex.error.message || JSON.stringify(ex.error)));
  if (!ex.stdout || !ex.stdout.trim()) throw new Error('empty output from claude');
  const r = JSON.parse(ex.stdout);
  usage = { duration_ms: r.duration_ms, output_tokens: r.usage?.output_tokens, models: Object.keys(r.modelUsage || {}) };
  if (r.is_error) throw new Error(String(r.result || r.subtype || 'claude reported an error'));
  const res = r.structured_output?.results;
  if (!Array.isArray(res)) throw new Error('no structured_output.results in claude output');
  const wanted = new Set(ids);
  rows = res.filter(x => wanted.has(String(x.id))).map(x => ({
    job_id: Number(x.id), relevant: !!x.relevant, role_type: x.role_type, seniority: x.seniority,
    min_years_required: x.min_years_required, location_ok: x.location_ok, reason: String(x.reason || '').slice(0, 300),
    model: 'haiku', effort: 'low' }));
  ok = true;
} catch (e) {
  error = String(e.message || e).slice(0, 1000) + (ex.stderr ? ' | ' + String(ex.stderr).slice(0, 600) : '');
}
const limit_hit = !ok && /limit|usage|quota|rate.?limit|429|resets?/i.test(error || '');
return [{ json: { ok, error, limit_hit, rows, requested: ids.length, screened: rows.length, usage } }];`;

const CMD = [
  "=mkdir -p /files/.ai && cd /files/.ai && F=job-screen-{{ $execution.id }} &&",
  'timeout 600 claude -p --model haiku --effort low --output-format json --no-session-persistence --tools ""',
  '--system-prompt "$(cat /prompts/job-filter.system.md)" --json-schema "$(cat /prompts/job-filter.schema.json)"',
  '< $F.txt > $F.out 2> $F.err; rc=$?; cat $F.out; echo "rc=$rc $(head -c 600 $F.err)" >&2; rm -f $F.txt $F.out $F.err; exit 0',
].join(' ');

const nodes = [
  { name: 'Every hour (:10)', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: [0, 100],
    parameters: { rule: { interval: [{ field: 'hours', hoursInterval: 1, triggerAtMinute: 10 }] } } },
  { name: 'Run manually', type: 'n8n-nodes-base.manualTrigger', typeVersion: 1, position: [0, 300], parameters: {} },
  { name: 'Get backlog (unscreened jobs)', type: 'n8n-nodes-base.postgres', typeVersion: 2.6, position: [220, 200], credentials: PG,
    parameters: { operation: 'executeQuery', options: {}, query:
      `SELECT j.id, j.company, j.title, j.location, left(j.description, 6000) AS description
FROM jobs j LEFT JOIN job_screening s ON s.job_id = j.id
WHERE s.job_id IS NULL
ORDER BY j.fetched_at, j.id
LIMIT ${BATCH};` } },
  // 0 rows → the workflow stops here: no Claude call, no usage spent.
  { name: 'Build one batch prompt', type: 'n8n-nodes-base.code', typeVersion: 2, position: [440, 200],
    parameters: { mode: 'runOnceForAllItems', jsCode: BUILD_PROMPT } },
  { name: 'Prompt to file', type: 'n8n-nodes-base.convertToFile', typeVersion: 1.1, position: [660, 200],
    parameters: { operation: 'toText', sourceProperty: 'prompt', binaryPropertyName: 'data', options: { fileName: 'prompt.txt', encoding: 'utf8' } } },
  { name: 'Write prompt to /files/.ai', type: 'n8n-nodes-base.readWriteFile', typeVersion: 1, position: [880, 200],
    parameters: { operation: 'write', fileName: '=/files/.ai/job-screen-{{ $execution.id }}.txt', dataPropertyName: 'data', options: {} } },
  { name: 'claude -p (Haiku, low effort)', type: 'n8n-nodes-base.executeCommand', typeVersion: 1, position: [1100, 200],
    onError: 'continueRegularOutput', parameters: { executeOnce: true, command: CMD } },
  { name: 'Parse result', type: 'n8n-nodes-base.code', typeVersion: 2, position: [1320, 200],
    parameters: { mode: 'runOnceForAllItems', jsCode: PARSE } },
  { name: 'AI call OK?', type: 'n8n-nodes-base.if', typeVersion: 2.2, position: [1540, 200],
    parameters: { conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 }, combinator: 'and',
      conditions: [{ id: 'ok', leftValue: '={{ $json.ok }}', rightValue: true, operator: { type: 'boolean', operation: 'true', singleValue: true } }] }, options: {} } },
  { name: 'One row per job', type: 'n8n-nodes-base.splitOut', typeVersion: 1, position: [1760, 80],
    parameters: { fieldToSplitOut: 'rows', include: 'noOtherFields', options: {} } },
  { name: 'Save screening results', type: 'n8n-nodes-base.postgres', typeVersion: 2.6, position: [1980, 80], credentials: PG,
    parameters: { schema: { __rl: true, mode: 'name', value: 'public' }, table: { __rl: true, mode: 'name', value: 'job_screening' },
      columns: { mappingMode: 'autoMapInputData', value: {}, matchingColumns: [], schema: [] }, options: { skipOnConflict: true } } },
  { name: 'Log: success', type: 'n8n-nodes-base.postgres', typeVersion: 2.6, position: [1760, 260], credentials: PG, executeOnce: true,
    parameters: { schema: { __rl: true, mode: 'name', value: 'public' }, table: { __rl: true, mode: 'name', value: 'automation_runs' },
      columns: { mappingMode: 'defineBelow', value: { task: 'job_screening', status: 'success', items: "={{ $('Parse result').first().json.screened }}",
        details: "={{ JSON.stringify({ requested: $('Parse result').first().json.requested, relevant: $('Parse result').first().json.rows.filter(r => r.relevant).length, usage: $('Parse result').first().json.usage }) }}" },
        matchingColumns: [], schema: [col('task'), col('status'), col('items', 'number'), col('details', 'object')] }, options: {} } },
  { name: 'Log: failed (jobs stay in backlog)', type: 'n8n-nodes-base.postgres', typeVersion: 2.6, position: [1760, 420], credentials: PG, executeOnce: true,
    parameters: { schema: { __rl: true, mode: 'name', value: 'public' }, table: { __rl: true, mode: 'name', value: 'automation_runs' },
      columns: { mappingMode: 'defineBelow', value: { task: 'job_screening', status: 'failed', items: 0, error: '={{ $json.error }}',
        details: '={{ JSON.stringify({ requested: $json.requested, limit_hit: $json.limit_hit }) }}' },
        matchingColumns: [], schema: [col('task'), col('status'), col('items', 'number'), col('error'), col('details', 'object')] }, options: {} } },
].map((n, i) => ({ id: `job-screen-node-${i + 1}`, ...n }));

const link = (...to) => ({ main: [to.map(node => ({ node, type: 'main', index: 0 }))] });
const wf = {
  name: 'AI job screening – hourly backlog (Haiku low)',
  nodes,
  connections: {
    'Every hour (:10)': link('Get backlog (unscreened jobs)'), 'Run manually': link('Get backlog (unscreened jobs)'),
    'Get backlog (unscreened jobs)': link('Build one batch prompt'),
    'Build one batch prompt': link('Prompt to file'),
    'Prompt to file': link('Write prompt to /files/.ai'),
    'Write prompt to /files/.ai': link('claude -p (Haiku, low effort)'),
    'claude -p (Haiku, low effort)': link('Parse result'),
    'Parse result': link('AI call OK?'),
    'AI call OK?': { main: [
      [{ node: 'One row per job', type: 'main', index: 0 }, { node: 'Log: success', type: 'main', index: 0 }],
      [{ node: 'Log: failed (jobs stay in backlog)', type: 'main', index: 0 }]] },
    'One row per job': link('Save screening results'),
  },
  settings: { executionOrder: 'v1', timezone: 'Asia/Jerusalem' },
};

const url = 'http://localhost:5678/api/v1/workflows' + (existingId ? '/' + existingId : '');
fetch(url, { method: existingId ? 'PUT' : 'POST', headers: { 'X-N8N-API-KEY': env.N8N_API_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(wf) })
  .then(async r => { const j = await r.json(); console.log(r.status, j.id ? `workflow id=${j.id} active=${j.active}` : JSON.stringify(j).slice(0, 800)); });
