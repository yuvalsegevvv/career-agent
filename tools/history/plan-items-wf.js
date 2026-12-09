// Weekly plan: input query reads the previous plans from the normalized tables (sql/012: weekly_plan_skills,
// plan_quests, plan_items) instead of the dropped JSON columns. Idempotent.
// usage (repo root): node tools/history/plan-items-wf.js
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
const NEW = `'previous_plans', (SELECT coalesce(json_agg(json_build_object(
        'week_start', w.week_start,
        'skills', (SELECT json_agg(json_build_object('skill_id', ps.skill_id::text, 'name', k.name, 'why', ps.why,
                                                     'weekly_goal', ps.weekly_goal) ORDER BY ps.rank)
                   FROM weekly_plan_skills ps JOIN skills k ON k.id = ps.skill_id WHERE ps.plan_id = w.id),
        'quest_title', pq.title, 'coding_quest', cq.title, 'coding_language', cq.language,
        'coding_concepts', (SELECT json_agg(i.text ORDER BY i.position) FROM plan_items i
                            WHERE i.quest_id = cq.id AND i.item_type = 'concept')) ORDER BY w.week_start DESC), '[]'::json)
     FROM (SELECT * FROM weekly_plans ORDER BY week_start DESC LIMIT 2) w
     LEFT JOIN plan_quests pq ON pq.plan_id = w.id AND pq.kind = 'project'
     LEFT JOIN plan_quests cq ON cq.plan_id = w.id AND cq.kind = 'coding'),`;
(async () => {
  const w = await api('GET');
  const get = w.nodes.find(n => n.name === 'Get ranked candidates + resume');
  const q = get.parameters.query;
  if (q.includes('plan_quests pq')) return console.log('already updated');
  const a = q.indexOf("'previous_plans',"), b = q.indexOf("'languages',", a);
  if (a < 0 || b < 0) throw new Error('previous_plans block not found');
  get.parameters.query = q.slice(0, a) + NEW + '\n  ' + q.slice(b);
  await api('PUT', { name: w.name, nodes: w.nodes, connections: w.connections, settings: w.settings });
  console.log('weekly plan workflow updated');
})().catch(e => { console.error(e.message); process.exit(1); });
