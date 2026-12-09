// Weekly plan: add the no-AI coding quest (user request 2026-12-07). Input gets `languages` (view language_demand,
// sql/011) and the previous coding quests; Parse result requires coding_quest. Idempotent.
// usage (repo root): node tools/history/coding-quest-wf.js
const fs = require('fs'), path = require('path');
const dir = path.join(__dirname, '..', '..');
const env = Object.fromEntries(fs.readFileSync(path.join(dir, '.env'), 'utf8').split(/\r?\n/)
  .filter(l => /^\s*[A-Z0-9_]+\s*=/.test(l)).map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^['"]|['"]$/g, '')]; }));
const H = { 'X-N8N-API-KEY': env.N8N_API_KEY, 'Content-Type': 'application/json' };
const URL = `http://localhost:${env.N8N_PORT || 5678}/api/v1/workflows/orjGLRYOscOslVcL`;
const api = async (method, body) => {
  const r = await fetch(URL, { method, headers: H, body: body && JSON.stringify(body) });
  const j = await r.json(); if (!r.ok) throw new Error(`${method} → ${r.status} ${JSON.stringify(j).slice(0, 300)}`); return j;
};
const rep = (s, a, b) => { if (s.includes(b)) return s; if (!s.includes(a)) throw new Error('not found: ' + a.slice(0, 60)); return s.replace(a, b); };
(async () => {
  const w = await api('GET');
  const get = w.nodes.find(n => n.name === 'Get ranked candidates + resume');
  get.parameters.query = rep(get.parameters.query,
    "'previous_plans', (SELECT coalesce(json_agg(json_build_object('week_start', week_start, 'skills', top_skills, 'quest_title', quest->>'title') ORDER BY week_start DESC), '[]'::json)",
    "'previous_plans', (SELECT coalesce(json_agg(json_build_object('week_start', week_start, 'skills', top_skills, 'quest_title', quest->>'title',\n" +
    "                                                              'coding_quest', coding_quest->>'title', 'coding_language', coding_quest->>'language',\n" +
    "                                                              'coding_concepts', coding_quest->'concepts') ORDER BY week_start DESC), '[]'::json)");
  get.parameters.query = rep(get.parameters.query,
    "  'already_learned',",
    "  'languages', (SELECT coalesce(json_agg(l), '[]'::json) FROM language_demand l),\n  'already_learned',");
  const parse = w.nodes.find(n => n.name === 'Parse result');
  parse.parameters.jsCode = rep(parse.parameters.jsCode,
    "  if (!Array.isArray(data.reading)) throw new Error('plan has no reading list');\n",
    "  if (!Array.isArray(data.reading)) throw new Error('plan has no reading list');\n" +
    "  if (!data.coding_quest || !Array.isArray(data.coding_quest.acceptance_criteria) || !data.coding_quest.acceptance_criteria.length) throw new Error('plan has no coding quest');\n");
  await api('PUT', { name: w.name, nodes: w.nodes, connections: w.connections, settings: w.settings });
  console.log('weekly plan workflow updated');
})().catch(e => { console.error(e.message); process.exit(1); });
