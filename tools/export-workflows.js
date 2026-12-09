// Exports the live n8n workflows into workflows/*.json (n8n is the source of truth; run this after every change in
// the editor, then commit). Re-exports every workflow already in workflows/ (matched by id); add a new one with
// id=file.json. Needs N8N_API_KEY in .env (n8n → Settings → n8n API). Never prints the key.
// usage (repo root): node tools/export-workflows.js [newId=new-file.json ...]
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..'), wfDir = path.join(root, 'workflows');
const env = Object.fromEntries(fs.readFileSync(path.join(root, '.env'), 'utf8').split(/\r?\n/)
  .filter(l => /^\s*[A-Z0-9_]+\s*=/.test(l)).map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^['"]|['"]$/g, '')]; }));
if (!env.N8N_API_KEY) { console.error('N8N_API_KEY is missing in .env (n8n → Settings → n8n API → Create an API key).'); process.exit(1); }
const port = env.N8N_PORT || '5678';

const targets = fs.readdirSync(wfDir).filter(f => f.endsWith('.json'))
  .map(f => ({ file: f, id: JSON.parse(fs.readFileSync(path.join(wfDir, f), 'utf8')).id }));
for (const p of process.argv.slice(2)) { const [id, file] = p.split('='); targets.push({ id, file }); }

(async () => {
  for (const { id, file } of targets) {
    const r = await fetch(`http://localhost:${port}/api/v1/workflows/${id}`, { headers: { 'X-N8N-API-KEY': env.N8N_API_KEY } });
    if (!r.ok) { console.error(`${file}: HTTP ${r.status}`); process.exitCode = 1; continue; }
    const w = await r.json();
    const out = { id: w.id, name: w.name, active: w.active, nodes: w.nodes, connections: w.connections, settings: w.settings };
    fs.writeFileSync(path.join(wfDir, file), JSON.stringify(out, null, 2) + '\n');
    console.log(`${file.padEnd(28)} ${String(w.nodes.length).padStart(3)} nodes  active=${w.active}`);
  }
})();
