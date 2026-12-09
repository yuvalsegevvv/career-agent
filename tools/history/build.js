// Builds the "Job intake" workflow (hourly check, runs when the Thursday 16:00 slot is due) and PUTs it via the API.
// usage: node build.js <projectDir> [workflowId]
const fs = require('fs'), path = require('path');
const [projectDir, existingId] = process.argv.slice(2);
const env = Object.fromEntries(fs.readFileSync(path.join(projectDir, '.env'), 'utf8').split(/\r?\n/)
  .filter(l => /^\s*[A-Z0-9_]+\s*=/.test(l)).map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^['"]|['"]$/g, '')]; }));
const code = f => fs.readFileSync(path.join(__dirname, f), 'utf8');
const PG = { postgres: { id: 'rcgjFnuTerT36c55', name: 'Postgres – career DB' } };
const UA = { parameters: [{ name: 'User-Agent', value: 'career-agent (personal, non-commercial job tracker)' }] };
const col = (id, type = 'string') => ({ id, displayName: id, required: false, defaultMatch: false, display: true, type, canBeUsedToMatch: true });

// The weekly slot = most recent Thursday 16:00 Israel time. Run if no successful run since then,
// and not more often than every 6h while it keeps failing (protects the public APIs, e.g. Remotive max 4/day).
const GATE_SQL = `
WITH local AS (SELECT now() AT TIME ZONE 'Asia/Jerusalem' AS t),
slot AS (
  SELECT ((date_trunc('week', t) + interval '3 days 16 hours')
          - CASE WHEN t < date_trunc('week', t) + interval '3 days 16 hours' THEN interval '7 days' ELSE interval '0' END)
         AT TIME ZONE 'Asia/Jerusalem' AS due_at
  FROM local),
runs AS (
  SELECT max(started_at) FILTER (WHERE status = 'success') AS last_ok,
         max(started_at) FILTER (WHERE status = 'started') AS last_try
  FROM automation_runs WHERE task = 'job_intake')
SELECT due_at, last_ok, last_try,
       ((last_ok IS NULL OR last_ok < due_at) AND (last_try IS NULL OR last_try < now() - interval '6 hours')) AS should_run,
       GREATEST(LEAST(now() - interval '168 hours', COALESCE(last_ok, now() - interval '168 hours')),
                now() - interval '30 days') AS cutoff
FROM slot, runs;`;

const nodes = [
  { name: 'Every hour', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: [0, 100],
    parameters: { rule: { interval: [{ field: 'hours', hoursInterval: 1, triggerAtMinute: 0 }] } } },
  { name: 'Run manually', type: 'n8n-nodes-base.manualTrigger', typeVersion: 1, position: [0, 300], parameters: {} },
  { name: 'Gate: is a run due?', type: 'n8n-nodes-base.postgres', typeVersion: 2.6, position: [220, 200], credentials: PG,
    parameters: { operation: 'executeQuery', query: GATE_SQL.trim(), options: {} } },
  { name: 'Due (or manual)?', type: 'n8n-nodes-base.if', typeVersion: 2.2, position: [440, 200],
    parameters: { conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 }, combinator: 'and',
      conditions: [{ id: 'due', leftValue: "={{ $json.should_run || $('Run manually').isExecuted }}", rightValue: true,
        operator: { type: 'boolean', operation: 'true', singleValue: true } }] }, options: {} } },
  { name: 'Log: started', type: 'n8n-nodes-base.postgres', typeVersion: 2.6, position: [660, 200], credentials: PG,
    parameters: { schema: { __rl: true, mode: 'name', value: 'public' }, table: { __rl: true, mode: 'name', value: 'automation_runs' },
      columns: { mappingMode: 'defineBelow', value: { task: 'job_intake', status: 'started',
        details: "={{ JSON.stringify({ cutoff: $('Gate: is a run due?').first().json.cutoff, manual: $('Run manually').isExecuted }) }}" },
        matchingColumns: [], schema: [col('task'), col('status'), col('details', 'object')] }, options: {} } },

  // --- ATS + remote boards (URLs live in job_sources) ---
  { name: 'Get active sources', type: 'n8n-nodes-base.postgres', typeVersion: 2.6, position: [880, 0], credentials: PG,
    parameters: { operation: 'executeQuery', query: 'SELECT id, kind, name, url FROM job_sources WHERE active ORDER BY id;', options: {} } },
  { name: 'Fetch source (read-only GET)', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [1100, 0],
    onError: 'continueRegularOutput', retryOnFail: true, maxTries: 2, waitBetweenTries: 3000,
    parameters: { url: '={{ $json.url }}', sendHeaders: true, headerParameters: UA,
      options: { batching: { batch: { batchSize: 1, batchInterval: 1500 } }, timeout: 60000,
        response: { response: { fullResponse: true, neverError: true, responseFormat: 'json' } } } } },
  { name: 'Normalize + filter (IL/remote, junior)', type: 'n8n-nodes-base.code', typeVersion: 2, position: [1320, 0], alwaysOutputData: true,
    parameters: { mode: 'runOnceForAllItems', jsCode: code('normalize.js') } },

  // --- Hacker News "Who is hiring?" ---
  { name: 'HN: find latest thread', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [880, 400],
    parameters: { url: 'https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&hitsPerPage=5', sendHeaders: true, headerParameters: UA, options: {} } },
  { name: 'HN: get thread comments', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [1100, 400],
    parameters: { url: "={{ 'https://hn.algolia.com/api/v1/items/' + $json.hits.find(h => /who is hiring/i.test(h.title)).objectID }}",
      sendHeaders: true, headerParameters: UA, options: { timeout: 60000 } } },
  { name: 'HN: normalize + filter', type: 'n8n-nodes-base.code', typeVersion: 2, position: [1320, 400], alwaysOutputData: true,
    parameters: { mode: 'runOnceForAllItems', jsCode: code('hn.js') } },

  // --- join both branches, store, log ---
  { name: 'Merge', type: 'n8n-nodes-base.merge', typeVersion: 3, position: [1540, 200], alwaysOutputData: true,
    parameters: { mode: 'append' } },
  { name: 'Drop empty items', type: 'n8n-nodes-base.code', typeVersion: 2, position: [1760, 100],
    parameters: { mode: 'runOnceForAllItems', jsCode: 'return $input.all().filter(i => i.json.external_id);' } },
  { name: 'Insert new jobs', type: 'n8n-nodes-base.postgres', typeVersion: 2.6, position: [1980, 100], credentials: PG,
    parameters: { schema: { __rl: true, mode: 'name', value: 'public' }, table: { __rl: true, mode: 'name', value: 'jobs' },
      columns: { mappingMode: 'autoMapInputData', value: {}, matchingColumns: [], schema: [] },
      options: { skipOnConflict: true } } },
  { name: 'Log: success', type: 'n8n-nodes-base.postgres', typeVersion: 2.6, position: [1760, 320], credentials: PG, executeOnce: true,
    parameters: { schema: { __rl: true, mode: 'name', value: 'public' }, table: { __rl: true, mode: 'name', value: 'automation_runs' },
      columns: { mappingMode: 'defineBelow', value: { task: 'job_intake', status: 'success',
        items: "={{ $('Merge').all().filter(i => i.json.external_id).length }}",
        details: "={{ JSON.stringify({ cutoff: $('Gate: is a run due?').first().json.cutoff, candidates: $('Merge').all().filter(i => i.json.external_id).length }) }}" },
        matchingColumns: [], schema: [col('task'), col('status'), col('items', 'number'), col('details', 'object')] }, options: {} } },
].map((n, i) => ({ id: `job-intake-node-${i + 1}`, ...n }));

const link = (...to) => ({ main: [to.map(node => ({ node, type: 'main', index: 0 }))] });
const wf = {
  name: 'Job intake – weekly (Thu 16:00, hourly catch-up)',
  nodes,
  connections: {
    'Every hour': link('Gate: is a run due?'), 'Run manually': link('Gate: is a run due?'),
    'Gate: is a run due?': link('Due (or manual)?'),
    'Due (or manual)?': { main: [[{ node: 'Log: started', type: 'main', index: 0 }], []] },
    'Log: started': link('Get active sources', 'HN: find latest thread'),
    'Get active sources': link('Fetch source (read-only GET)'),
    'Fetch source (read-only GET)': link('Normalize + filter (IL/remote, junior)'),
    'Normalize + filter (IL/remote, junior)': { main: [[{ node: 'Merge', type: 'main', index: 0 }]] },
    'HN: find latest thread': link('HN: get thread comments'),
    'HN: get thread comments': link('HN: normalize + filter'),
    'HN: normalize + filter': { main: [[{ node: 'Merge', type: 'main', index: 1 }]] },
    // first connection (insert) runs before the second (log), so a failed insert means no success row → retried
    'Merge': link('Drop empty items', 'Log: success'),
    'Drop empty items': link('Insert new jobs'),
  },
  settings: { executionOrder: 'v1', timezone: 'Asia/Jerusalem' },
};

const url = 'http://localhost:5678/api/v1/workflows' + (existingId ? '/' + existingId : '');
fetch(url, { method: existingId ? 'PUT' : 'POST', headers: { 'X-N8N-API-KEY': env.N8N_API_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(wf) })
  .then(async r => { const j = await r.json(); console.log(r.status, j.id ? `workflow id=${j.id} active=${j.active}` : JSON.stringify(j).slice(0, 800)); });
