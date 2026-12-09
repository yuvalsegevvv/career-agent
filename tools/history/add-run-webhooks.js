// Adds a "Webhook: run now (website)" trigger (POST /webhook/career/run/<task>) to each AI workflow, wired like
// "Run manually". In the weekly plan, the webhook also bypasses the gate (= regenerate). Idempotent.
// usage: node add-run-webhooks.js <projectDir>
const fs = require('fs'), path = require('path');
const [projectDir] = process.argv.slice(2);
const env = Object.fromEntries(fs.readFileSync(path.join(projectDir, '.env'), 'utf8').split(/\r?\n/)
  .filter(l => /^\s*[A-Z0-9_]+\s*=/.test(l)).map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^['"]|['"]$/g, '')]; }));
const H = { 'X-N8N-API-KEY': env.N8N_API_KEY, 'Content-Type': 'application/json' };
const API = 'http://localhost:5678/api/v1/workflows';
const WF = {
  aNdo8YyWTap1asdO: 'job_screening', ukyhRn9f9R994xfq: 'resume_skills', PMvwSb6DxUhVHUwh: 'job_skills',
  fSUhhG7GEbvXMZhw: 'skill_ease', orjGLRYOscOslVcL: 'weekly_plan',
};
const NAME = 'Webhook: run now (website)';

(async () => {
  for (const [id, task] of Object.entries(WF)) {
    const w = await (await fetch(`${API}/${id}`, { headers: H })).json();
    const manual = w.nodes.find(n => n.name === 'Run manually');
    w.nodes = w.nodes.filter(n => n.name !== NAME);
    w.nodes.push({
      id: `${task}-run-now`, name: NAME, type: 'n8n-nodes-base.webhook', typeVersion: 2,
      position: [manual.position[0], manual.position[1] + 200], webhookId: `career-run-${task}`,
      parameters: { httpMethod: 'POST', path: `career/run/${task.replace(/_/g, '-')}`, responseMode: 'lastNode', responseData: 'noData', options: {} },
    });
    w.connections[NAME] = JSON.parse(JSON.stringify(w.connections['Run manually']));
    if (task === 'weekly_plan') {
      const gate = w.nodes.find(n => n.name === 'Due (or run manually)?');
      const conds = gate.parameters.conditions.conditions.filter(c => c.id !== 'webhook');
      conds.push({ id: 'webhook', leftValue: `={{ $('${NAME}').isExecuted }}`, rightValue: true,
                   operator: { type: 'boolean', operation: 'true', singleValue: true } });
      gate.parameters.conditions.conditions = conds;
    }
    const body = { name: w.name, nodes: w.nodes, connections: w.connections, settings: w.settings };
    const r = await fetch(`${API}/${id}`, { method: 'PUT', headers: H, body: JSON.stringify(body) });
    const out = await r.json();
    if (!out.id) { console.log(task, r.status, JSON.stringify(out).slice(0, 400)); continue; }
    let active = out.active;
    if (!active) active = (await (await fetch(`${API}/${id}/activate`, { method: 'POST', headers: H })).json()).active;
    console.log(task.padEnd(14), 'webhook /webhook/career/run/' + task.replace(/_/g, '-'), 'active=' + active);
  }
})();
