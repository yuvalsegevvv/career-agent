// Weekly plan: send already_learned in the input, run finish-plan.js (learned filter + YouTube videos) after the
// reading-URL check. Idempotent. usage: node plan-videos.js <projectDir>
const fs = require('fs'), path = require('path');
const [dir] = process.argv.slice(2);
const env = Object.fromEntries(fs.readFileSync(path.join(dir, '.env'), 'utf8').split(/\r?\n/)
  .filter(l => /^\s*[A-Z0-9_]+\s*=/.test(l)).map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^['"]|['"]$/g, '')]; }));
const H = { 'X-N8N-API-KEY': env.N8N_API_KEY, 'Content-Type': 'application/json' };
const URL_ = 'http://localhost:5678/api/v1/workflows/orjGLRYOscOslVcL';
(async () => {
  const w = await (await fetch(URL_, { headers: H })).json();
  const q = w.nodes.find(n => n.name === 'Get ranked candidates + resume');
  const LEARNED = `,
  'already_learned', (SELECT coalesce(json_agg(json_build_object('kind', l.kind, 'skill', k.name, 'title', l.title, 'url', l.url,
                                                                 'done', l.done_at::date) ORDER BY l.done_at DESC), '[]'::json)
                      FROM (SELECT * FROM learning_log ORDER BY done_at DESC LIMIT 60) l LEFT JOIN skills k ON k.id = l.skill_id)
)::text AS input;`;
  if (!q.parameters.query.includes('already_learned')) q.parameters.query = q.parameters.query.replace(/\n\)::text AS input;\s*$/, LEARNED);
  const c = w.nodes.find(n => n.type === 'n8n-nodes-base.executeCommand');
  c.parameters.command = c.parameters.command.replace(/node \/prompts\/check-reading-urls\.js < \$F\.out(?: \| node \/prompts\/finish-plan\.js \$F\.txt)?;/,
    'node /prompts/check-reading-urls.js < $F.out | node /prompts/finish-plan.js $F.txt;');
  const r = await fetch(URL_, { method: 'PUT', headers: H, body: JSON.stringify({ name: w.name, nodes: w.nodes, connections: w.connections, settings: w.settings }) });
  console.log(r.status, q.parameters.query.includes('already_learned'), c.parameters.command.includes('finish-plan.js'));
})();
