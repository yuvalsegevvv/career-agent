// Builds two backlog-style AI workflows: "Resume skills" and "Job skill extraction".
// usage: node build-skills.js <projectDir> <resume|jobs> [workflowId]
const fs = require('fs'), path = require('path');
const [projectDir, which, existingId] = process.argv.slice(2);
const env = Object.fromEntries(fs.readFileSync(path.join(projectDir, '.env'), 'utf8').split(/\r?\n/)
  .filter(l => /^\s*[A-Z0-9_]+\s*=/.test(l)).map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^['"]|['"]$/g, '')]; }));
const PG = { postgres: { id: 'rcgjFnuTerT36c55', name: 'Postgres – career DB' } };
const col = (id, type = 'string') => ({ id, displayName: id, required: false, defaultMatch: false, display: true, type, canBeUsedToMatch: true });
const pgInsert = (table, value, schema) => ({ schema: { __rl: true, mode: 'name', value: 'public' }, table: { __rl: true, mode: 'name', value: table },
  columns: { mappingMode: 'defineBelow', value, matchingColumns: [], schema }, options: {} });

// claude -p call; prompt comes from a file (too big for a command-line argument). Always exits 0; errors go to stderr text.
const claudeCmd = (tag, systemFiles, schemaFile, model = 'haiku', effort = 'low', post = 'cat $F.out') => [
  `=mkdir -p /files/.ai && cd /files/.ai && F=${tag}-{{ $execution.id }} &&`,
  `timeout 900 claude -p --model ${model} --effort ${effort} --output-format json --no-session-persistence --tools ""`,
  `--system-prompt "$(cat ${systemFiles.map(f => '/prompts/' + f).join(' ')})" --json-schema "$(cat /prompts/${schemaFile})"`,
  '< $F.txt > $F.out 2> $F.err; rc=$?; ' + post + '; echo "rc=$rc $(head -c 600 $F.err)" >&2; rm -f $F.txt $F.out $F.err; exit 0',
].join(' ');

const PARSE = (validate) => `// claude JSON → structured output. Anything unexpected = failed run; nothing is saved, work stays pending.
const ex = $input.first().json;
let ok = false, error = null, data = null, usage = null;
try {
  if (ex.error) throw new Error(typeof ex.error === 'string' ? ex.error : (ex.error.message || JSON.stringify(ex.error)));
  if (!ex.stdout || !ex.stdout.trim()) throw new Error('empty output from claude');
  const r = JSON.parse(ex.stdout);
  usage = { duration_ms: r.duration_ms, output_tokens: r.usage?.output_tokens, models: Object.keys(r.modelUsage || {}) };
  if (r.is_error) throw new Error(String(r.result || r.subtype || 'claude reported an error'));
  data = r.structured_output;
  if (!data) throw new Error('no structured_output in claude output');
  ${validate}
  ok = true;
} catch (e) {
  error = String(e.message || e).slice(0, 1000) + (ex.stderr ? ' | ' + String(ex.stderr).slice(0, 600) : '');
}
const limit_hit = !ok && /limit|usage|quota|rate.?limit|429|resets?/i.test(error || '');
return [{ json: { ok, error, limit_hit, data, usage } }];`;

const known = { name: 'Get known skill names', type: 'n8n-nodes-base.postgres', typeVersion: 2.6, credentials: PG, executeOnce: true, alwaysOutputData: true,
  parameters: { operation: 'executeQuery', query: 'SELECT name FROM skills ORDER BY lower(name);', options: {} } };

const CMD_NAME = { haiku: 'claude -p (Haiku, low effort)', sonnet: 'claude -p (Sonnet, medium effort)' };
function tail(tag, task, systemFiles, schemaFile, x0, payloadExpr, itemsExpr, detailsExpr, o = {}) {
  const model = o.model || 'haiku', effort = o.effort || 'low';
  return [
    { name: 'Prompt to file', type: 'n8n-nodes-base.convertToFile', typeVersion: 1.1, position: [x0, 200],
      parameters: { operation: 'toText', sourceProperty: 'prompt', binaryPropertyName: 'data', options: { fileName: 'prompt.txt', encoding: 'utf8' } } },
    { name: 'Write prompt to /files/.ai', type: 'n8n-nodes-base.readWriteFile', typeVersion: 1, position: [x0 + 220, 200],
      parameters: { operation: 'write', fileName: `=/files/.ai/${tag}-{{ $execution.id }}.txt`, dataPropertyName: 'data', options: {} } },
    { name: CMD_NAME[model], type: 'n8n-nodes-base.executeCommand', typeVersion: 1, position: [x0 + 440, 200],
      onError: 'continueRegularOutput', parameters: { executeOnce: true, command: claudeCmd(tag, systemFiles, schemaFile, model, effort, o.post) } },
    { name: 'Parse result', type: 'n8n-nodes-base.code', typeVersion: 2, position: [x0 + 660, 200], parameters: { mode: 'runOnceForAllItems', jsCode: PARSE_CODE[task] } },
    { name: 'AI call OK?', type: 'n8n-nodes-base.if', typeVersion: 2.2, position: [x0 + 880, 200],
      parameters: { conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 }, combinator: 'and',
        conditions: [{ id: 'ok', leftValue: '={{ $json.ok }}', rightValue: true, operator: { type: 'boolean', operation: 'true', singleValue: true } }] }, options: {} } },
    { name: 'Store raw AI result', type: 'n8n-nodes-base.postgres', typeVersion: 2.6, position: [x0 + 1100, 100], credentials: PG,
      parameters: pgInsert('ai_results', { task, payload: payloadExpr }, [col('task'), col('payload', 'object')]) },
    { name: 'Apply to skills tables', type: 'n8n-nodes-base.postgres', typeVersion: 2.6, position: [x0 + 1320, 100], credentials: PG, executeOnce: true,
      parameters: { operation: 'executeQuery', query: 'SELECT apply_ai_results() AS applied, (SELECT apply_error FROM ai_results ORDER BY id DESC LIMIT 1) AS apply_error;', options: {} } },
    { name: 'Log: success', type: 'n8n-nodes-base.postgres', typeVersion: 2.6, position: [x0 + 1540, 100], credentials: PG, executeOnce: true,
      parameters: pgInsert('automation_runs', { task, status: '={{ $json.apply_error ? "failed" : "success" }}', items: itemsExpr, error: '={{ $json.apply_error || "" }}', details: detailsExpr },
        [col('task'), col('status'), col('items', 'number'), col('error'), col('details', 'object')]) },
    { name: 'Log: failed (stays in backlog)', type: 'n8n-nodes-base.postgres', typeVersion: 2.6, position: [x0 + 1100, 320], credentials: PG, executeOnce: true,
      parameters: pgInsert('automation_runs', { task, status: 'failed', items: 0, error: '={{ $json.error }}', details: '={{ JSON.stringify({ limit_hit: $json.limit_hit }) }}' },
        [col('task'), col('status'), col('items', 'number'), col('error'), col('details', 'object')]) },
  ];
}
const tailConnectionsFor = (model = 'haiku') => ({
  'Prompt to file': 'Write prompt to /files/.ai', 'Write prompt to /files/.ai': CMD_NAME[model],
  [CMD_NAME[model]]: 'Parse result', 'Parse result': 'AI call OK?',
  'Store raw AI result': 'Apply to skills tables', 'Apply to skills tables': 'Log: success',
});
const tailConnections = tailConnectionsFor('haiku');

const PARSE_CODE = {
  resume_skills: PARSE(`if (!Array.isArray(data.skills) || !data.skills.length || !data.profile) throw new Error('resume result has no skills/profile');`),
  skill_ease: PARSE(`const wanted = new Set($('Build one batch prompt').first().json.ids);
  if (!Array.isArray(data.results)) throw new Error('no results array');
  data.results = data.results.filter(x => wanted.has(String(x.id)) && Number.isInteger(x.ease));
  if (!data.results.length) throw new Error('no usable ease ratings for the requested skills');`),
  weekly_plan: PARSE(`if (!Array.isArray(data.top_skills) || data.top_skills.length !== 3) throw new Error('plan needs exactly 3 top skills');
  if (!data.quest || !Array.isArray(data.quest.steps) || !data.quest.steps.length) throw new Error('plan has no quest steps');
  if (!Array.isArray(data.reading)) throw new Error('plan has no reading list');`),
  job_skills: PARSE(`const wanted = new Set($('Build one batch prompt').first().json.ids);
  if (!Array.isArray(data.results)) throw new Error('no results array');
  data.results = data.results.filter(x => wanted.has(String(x.id)) && Array.isArray(x.skills));
  if (!data.results.length) throw new Error('no usable results for the requested jobs');`),
};

let wf;
const GATE_PLAN = "-- One row always. should_run: this week's plan is missing, Thursday's intake ran (or the slot is >24h old),\n-- the rest of the AI backlog is empty (or >24h old), a resume exists, and no failed try in the last 3h.\nSELECT s.week_start, s.slot,\n  (NOT s.done\n   AND EXISTS (SELECT 1 FROM current_resume)\n   AND (now() > s.slot + interval '24 hours' OR (\n        EXISTS (SELECT 1 FROM automation_runs WHERE task = 'job_intake' AND status = 'success' AND started_at >= s.slot - interval '16 hours')\n        AND (SELECT coalesce(sum(pending), 0) FROM ai_backlog WHERE task <> 'weekly_plan') = 0))\n   AND coalesce((SELECT max(started_at) FROM automation_runs WHERE task = 'weekly_plan' AND status = 'failed'), '-infinity') < now() - interval '3 hours'\n  ) AS should_run\nFROM weekly_plan_slot s;";
const PLAN_INPUT = "SELECT json_build_object(\n  'week_start', (SELECT week_start FROM weekly_plan_slot),\n  'profile', (SELECT profile FROM current_resume),\n  'resume_skills', (SELECT json_agg(json_build_object('name', k.name, 'level', rs.level) ORDER BY rs.level DESC, k.name)\n                    FROM resume_skills rs JOIN skills k ON k.id = rs.skill_id WHERE rs.resume_id = (SELECT id FROM current_resume)),\n  'candidates', (SELECT json_agg(x) FROM (\n      SELECT id::text AS id, name, kind, status, score, demand, companies_all, companies_relevant, gap, ease, ease_note,\n             ai_workflow_relevance, recently_planned\n      FROM skill_priorities ORDER BY score DESC LIMIT 10) x),\n  'previous_plans', (SELECT coalesce(json_agg(json_build_object('week_start', week_start, 'skills', top_skills, 'quest_title', quest->>'title') ORDER BY week_start DESC), '[]'::json)\n                     FROM (SELECT * FROM weekly_plans ORDER BY week_start DESC LIMIT 2) w)\n)::text";
if (which === 'resume') {
  const HASH_CODE = `// Detect a new/changed resume by hashing its text (two 32-bit FNV-1a variants + length; no crypto module needed).
const text = ($json.text || '').trim();
const fnv = (s, seed) => { let h = seed >>> 0; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h.toString(16).padStart(8, '0'); };
const file_name = $('Read resume PDFs').item.binary?.data?.fileName || 'resume.pdf';
return { json: { file_name, file_hash: fnv(text, 2166136261) + fnv(text, 33554467) + '-' + text.length, text } };`;
  const nodes = [
    { name: 'Every hour (:20)', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: [0, 100],
      parameters: { rule: { interval: [{ field: 'hours', hoursInterval: 1, triggerAtMinute: 20 }] } } },
    { name: 'Run manually', type: 'n8n-nodes-base.manualTrigger', typeVersion: 1, position: [0, 300], parameters: {} },
    { name: 'Read resume PDFs', type: 'n8n-nodes-base.readWriteFile', typeVersion: 1, position: [220, 200],
      parameters: { operation: 'read', fileSelector: '/files/*.pdf', options: {} } },
    { name: 'PDF to text', type: 'n8n-nodes-base.extractFromFile', typeVersion: 1, position: [440, 200],
      parameters: { operation: 'pdf', binaryPropertyName: 'data', options: { joinPages: true } } },
    { name: 'Hash text', type: 'n8n-nodes-base.code', typeVersion: 2, position: [660, 200], parameters: { mode: 'runOnceForEachItem', jsCode: HASH_CODE } },
    { name: 'Already processed?', type: 'n8n-nodes-base.postgres', typeVersion: 2.6, position: [880, 200], credentials: PG,
      parameters: { operation: 'executeQuery', options: {},
        query: "=SELECT (SELECT count(*) FROM resume WHERE file_hash = '{{ $json.file_hash.replace(/[^0-9a-f-]/g, '') }}')::int AS done;" } },
    { name: 'Keep one new resume', type: 'n8n-nodes-base.code', typeVersion: 2, position: [1100, 200],
      parameters: { mode: 'runOnceForAllItems', jsCode: `// Nothing new → no output → workflow stops (no Claude call). One resume per run.
const h = $('Hash text').all();
const fresh = $input.all().map((x, i) => (x.json.done === 0 && h[i].json.text.length > 200) ? h[i] : null).filter(Boolean);
return fresh.slice(0, 1);` } },
    { ...known, position: [1320, 200] },
    { name: 'Build one batch prompt', type: 'n8n-nodes-base.code', typeVersion: 2, position: [1540, 200],
      parameters: { mode: 'runOnceForAllItems', jsCode: `const r = $('Keep one new resume').first().json;
const names = $('Get known skill names').all().map(i => i.json.name).filter(Boolean);
const prompt = 'KNOWN SKILLS: ' + (names.join(', ') || '(none yet)') + '\\n\\nRESUME (' + r.file_name + '):\\n' + r.text;
return [{ json: { prompt, file_name: r.file_name, file_hash: r.file_hash, text: r.text } }];` } },
    ...tail('resume', 'resume_skills', ['resume-skills.system.md', 'skills-common.md'], 'resume-skills.schema.json', 1760,
      "={{ JSON.stringify({ file_name: $('Build one batch prompt').first().json.file_name, file_hash: $('Build one batch prompt').first().json.file_hash, text: $('Build one batch prompt').first().json.text, profile: $json.data.profile, skills: $json.data.skills }) }}",
      "={{ $('Parse result').first().json.data.skills.length }}",
      "={{ JSON.stringify({ file: $('Build one batch prompt').first().json.file_name, usage: $('Parse result').first().json.usage }) }}"),
  ];
  wf = { name: 'AI resume skills – hourly check for new resume (Haiku low)', nodes, connections: {
    'Every hour (:20)': 'Read resume PDFs', 'Run manually': 'Read resume PDFs', 'Read resume PDFs': 'PDF to text', 'PDF to text': 'Hash text',
    'Hash text': 'Already processed?', 'Already processed?': 'Keep one new resume', 'Keep one new resume': 'Get known skill names',
    'Get known skill names': 'Build one batch prompt', 'Build one batch prompt': 'Prompt to file', ...tailConnections } };
} else if (which === 'ease') {
  const nodes = [
    { name: 'Every hour (:40)', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: [0, 100],
      parameters: { rule: { interval: [{ field: 'hours', hoursInterval: 1, triggerAtMinute: 40 }] } } },
    { name: 'Run manually', type: 'n8n-nodes-base.manualTrigger', typeVersion: 1, position: [0, 300], parameters: {} },
    { name: 'Get backlog (skills without ease)', type: 'n8n-nodes-base.postgres', typeVersion: 2.6, position: [220, 200], credentials: PG,
      parameters: { operation: 'executeQuery', options: {}, query:
`-- candidate skills not rated yet, or rated against an older resume (no resume yet → nothing to do)
SELECT c.id, c.name, c.category, c.kind
FROM skill_candidates c LEFT JOIN skill_assessment a ON a.skill_id = c.id
WHERE (a.skill_id IS NULL OR a.resume_id IS DISTINCT FROM (SELECT id FROM current_resume))
  AND EXISTS (SELECT 1 FROM current_resume)
ORDER BY c.companies_all DESC, c.id
LIMIT 150;` } },
    { name: 'Get resume', type: 'n8n-nodes-base.postgres', typeVersion: 2.6, position: [440, 200], credentials: PG, executeOnce: true,
      parameters: { operation: 'executeQuery', options: {}, query:
`SELECT r.id, r.profile,
       (SELECT json_agg(json_build_object('name', k.name, 'level', rs.level) ORDER BY rs.level DESC, k.name)
        FROM resume_skills rs JOIN skills k ON k.id = rs.skill_id WHERE rs.resume_id = r.id) AS skills
FROM current_resume r;` } },
    { name: 'Build one batch prompt', type: 'n8n-nodes-base.code', typeVersion: 2, position: [660, 200],
      parameters: { mode: 'runOnceForAllItems', jsCode: `const skills = $('Get backlog (skills without ease)').all().map(i => i.json);
const r = $('Get resume').first().json;
const prompt = 'PROFILE: ' + JSON.stringify(r.profile) + '\\n\\nRESUME SKILLS (name: level): ' + (r.skills || []).map(s => s.name + ': ' + s.level).join('; ') +
  '\\n\\nRate these ' + skills.length + ' skills. Return one result per id.\\n' + skills.map(s => s.id + ' | ' + s.name + ' | ' + s.category + ' | ' + s.kind).join('\\n');
return [{ json: { prompt, ids: skills.map(s => String(s.id)), resume_id: r.id } }];` } },
    ...tail('ease', 'skill_ease', ['skill-ease.system.md'], 'skill-ease.schema.json', 880,
      "={{ JSON.stringify({ resume_id: $('Build one batch prompt').first().json.resume_id, model: 'haiku/low', results: $json.data.results }) }}",
      "={{ $('Parse result').first().json.data.results.length }}",
      "={{ JSON.stringify({ requested: $('Build one batch prompt').first().json.ids.length, usage: $('Parse result').first().json.usage }) }}"),
  ];
  wf = { name: 'AI skill ease – hourly backlog (Haiku low)', nodes, connections: {
    'Every hour (:40)': 'Get backlog (skills without ease)', 'Run manually': 'Get backlog (skills without ease)',
    'Get backlog (skills without ease)': 'Get resume', 'Get resume': 'Build one batch prompt',
    'Build one batch prompt': 'Prompt to file', ...tailConnections } };
} else if (which === 'plan') {
  const nodes = [
    { name: 'Every hour (:50)', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: [0, 100],
      parameters: { rule: { interval: [{ field: 'hours', hoursInterval: 1, triggerAtMinute: 50 }] } } },
    { name: 'Run manually', type: 'n8n-nodes-base.manualTrigger', typeVersion: 1, position: [0, 300], parameters: {} },
    { name: 'Gate: plan due?', type: 'n8n-nodes-base.postgres', typeVersion: 2.6, position: [220, 200], credentials: PG,
      parameters: { operation: 'executeQuery', options: {}, query: GATE_PLAN } },
    { name: 'Due (or run manually)?', type: 'n8n-nodes-base.if', typeVersion: 2.2, position: [440, 200],
      parameters: { conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 }, combinator: 'or',
        conditions: [
          { id: 'due', leftValue: '={{ $json.should_run }}', rightValue: true, operator: { type: 'boolean', operation: 'true', singleValue: true } },
          { id: 'manual', leftValue: "={{ $('Run manually').isExecuted }}", rightValue: true, operator: { type: 'boolean', operation: 'true', singleValue: true } },
        ] }, options: {} } },
    { name: 'Get ranked candidates + resume', type: 'n8n-nodes-base.postgres', typeVersion: 2.6, position: [660, 100], credentials: PG,
      parameters: { operation: 'executeQuery', options: {}, query: PLAN_INPUT + ' AS input;' } },
    { name: 'Build one batch prompt', type: 'n8n-nodes-base.code', typeVersion: 2, position: [880, 100],
      parameters: { mode: 'runOnceForAllItems', jsCode: `const raw = $input.first().json.input;
const input = typeof raw === 'string' ? JSON.parse(raw) : raw;
if (!input.candidates || input.candidates.length < 3) throw new Error('fewer than 3 candidate skills - nothing to plan');
return [{ json: { prompt: 'Write the plan for this input:\\n' + JSON.stringify(input, null, 1), week_start: input.week_start, candidates: input.candidates } }];` } },
    ...tail('plan', 'weekly_plan', ['weekly-plan.system.md'], 'weekly-plan.schema.json', 1100,
      "={{ JSON.stringify({ week_start: $('Build one batch prompt').first().json.week_start, model: 'sonnet/medium', candidates: $('Build one batch prompt').first().json.candidates, plan: $json.data }) }}",
      '={{ 1 }}',
      "={{ JSON.stringify({ week_start: $('Build one batch prompt').first().json.week_start, reading: $('Parse result').first().json.data.reading.length, dropped_reading: ($('Parse result').first().json.data.dropped_reading || []).length, usage: $('Parse result').first().json.usage }) }}",
      { model: 'sonnet', effort: 'medium', post: 'node /prompts/check-reading-urls.js < $F.out' }),
  ];
  wf = { name: 'AI weekly plan – Friday 08:00 slot, hourly catch-up (Sonnet medium)', nodes, connections: {
    'Every hour (:50)': 'Gate: plan due?', 'Run manually': 'Gate: plan due?',
    'Get ranked candidates + resume': 'Build one batch prompt', 'Build one batch prompt': 'Prompt to file', ...tailConnectionsFor('sonnet') } };
} else {
  const nodes = [
    { name: 'Every hour (:30)', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: [0, 100],
      parameters: { rule: { interval: [{ field: 'hours', hoursInterval: 1, triggerAtMinute: 30 }] } } },
    { name: 'Run manually', type: 'n8n-nodes-base.manualTrigger', typeVersion: 1, position: [0, 300], parameters: {} },
    { name: 'Get backlog (jobs without skills)', type: 'n8n-nodes-base.postgres', typeVersion: 2.6, position: [220, 200], credentials: PG,
      parameters: { operation: 'executeQuery', options: {}, query:
`SELECT j.id, j.company, j.title, left(j.description, 6000) AS description
FROM jobs j JOIN job_screening s ON s.job_id = j.id
WHERE j.processed_at IS NULL AND s.role_type <> 'non_dev'
ORDER BY s.relevant DESC, j.fetched_at, j.id
LIMIT 12;` } },
    { ...known, position: [440, 200] },
    { name: 'Build one batch prompt', type: 'n8n-nodes-base.code', typeVersion: 2, position: [660, 200],
      parameters: { mode: 'runOnceForAllItems', jsCode: `const jobs = $('Get backlog (jobs without skills)').all().map(i => i.json);
const names = $('Get known skill names').all().map(i => i.json.name).filter(Boolean);
const prompt = 'KNOWN SKILLS: ' + (names.join(', ') || '(none yet)') + '\\n\\nExtract the skills of these ' + jobs.length + ' job posts. Return one result per id.\\n\\n' +
  jobs.map(j => '### ' + j.id + '\\nCompany: ' + j.company + '\\nTitle: ' + j.title + '\\nDescription:\\n' + (j.description || '')).join('\\n\\n');
return [{ json: { prompt, ids: jobs.map(j => String(j.id)) } }];` } },
    ...tail('skills', 'job_skills', ['job-skills.system.md', 'skills-common.md'], 'job-skills.schema.json', 880,
      '={{ JSON.stringify({ results: $json.data.results }) }}',
      "={{ $('Parse result').first().json.data.results.length }}",
      "={{ JSON.stringify({ requested: $('Build one batch prompt').first().json.ids.length, skills: $('Parse result').first().json.data.results.reduce((a, r) => a + r.skills.length, 0), usage: $('Parse result').first().json.usage }) }}"),
  ];
  wf = { name: 'AI job skill extraction – hourly backlog (Haiku low)', nodes, connections: {
    'Every hour (:30)': 'Get backlog (jobs without skills)', 'Run manually': 'Get backlog (jobs without skills)',
    'Get backlog (jobs without skills)': 'Get known skill names', 'Get known skill names': 'Build one batch prompt',
    'Build one batch prompt': 'Prompt to file', ...tailConnections } };
}

// connections: simple "from: to" map → n8n format; plus the IF branches
const conn = {};
for (const [from, to] of Object.entries(wf.connections)) conn[from] = { main: [[{ node: to, type: 'main', index: 0 }]] };
if (which === 'plan') { conn['Gate: plan due?'] = { main: [[{ node: 'Due (or run manually)?', type: 'main', index: 0 }]] };
  conn['Due (or run manually)?'] = { main: [[{ node: 'Get ranked candidates + resume', type: 'main', index: 0 }], []] }; }
conn['AI call OK?'] = { main: [[{ node: 'Store raw AI result', type: 'main', index: 0 }], [{ node: 'Log: failed (stays in backlog)', type: 'main', index: 0 }]] };
const body = { name: wf.name, nodes: wf.nodes.map((n, i) => ({ id: `${which}-node-${i + 1}`, ...n })), connections: conn,
  settings: { executionOrder: 'v1', timezone: 'Asia/Jerusalem' } };

const url = 'http://localhost:5678/api/v1/workflows' + (existingId ? '/' + existingId : '');
fetch(url, { method: existingId ? 'PUT' : 'POST', headers: { 'X-N8N-API-KEY': env.N8N_API_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  .then(async r => { const j = await r.json(); console.log(r.status, j.id ? `${which}: workflow id=${j.id} active=${j.active}` : JSON.stringify(j).slice(0, 800)); });
