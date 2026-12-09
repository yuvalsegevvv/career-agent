// node set-schedule.js <projectDir> <workflowId> <triggerName> <minute|hourly:M>
const fs = require('fs'), path = require('path');
const [dir, id, trig, mode] = process.argv.slice(2);
const env = Object.fromEntries(fs.readFileSync(path.join(dir, '.env'), 'utf8').split(/\r?\n/).filter(l => /^\s*[A-Z0-9_]+\s*=/.test(l)).map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^['"]|['"]$/g, '')]; }));
const H = { 'X-N8N-API-KEY': env.N8N_API_KEY, 'Content-Type': 'application/json' }, U = 'http://localhost:5678/api/v1/workflows/' + id;
(async () => {
  const w = await (await fetch(U, { headers: H })).json();
  const n = w.nodes.find(n => n.name === trig);
  n.parameters.rule = { interval: [mode === 'minute' ? { field: 'minutes', minutesInterval: 1 } : { field: 'hours', hoursInterval: 1, triggerAtMinute: Number(mode.split(':')[1]) }] };
  const r = await fetch(U, { method: 'PUT', headers: H, body: JSON.stringify({ name: w.name, nodes: w.nodes, connections: w.connections, settings: w.settings }) });
  console.log(trig, '->', mode, r.status);
})();
