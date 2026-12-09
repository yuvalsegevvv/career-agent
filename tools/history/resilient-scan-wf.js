// Review fix 2026-12-08 (user: "if one website doesn't respond, scan the rest").
// Job intake: the Hacker News branch had no error handling, so an Algolia outage failed the whole scan before the
// jobs of all other boards were inserted. Now every HN node continues on error (2 retries, 60 s timeout) and the log
// row says which sources failed (details.failed_sources, details.hn). Idempotent.
// usage (repo root): node tools/history/resilient-scan-wf.js   then: node tools/export-workflows.js
const fs = require('fs'), path = require('path');
const dir = path.join(__dirname, '..', '..');
const env = Object.fromEntries(fs.readFileSync(path.join(dir, '.env'), 'utf8').split(/\r?\n/)
  .filter(l => /^\s*[A-Z0-9_]+\s*=/.test(l)).map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^['"]|['"]$/g, '')]; }));
const H = { 'X-N8N-API-KEY': env.N8N_API_KEY, 'Content-Type': 'application/json' };
const API = `http://localhost:${env.N8N_PORT || 5678}/api/v1`;
const api = async (method, p, body) => {
  const r = await fetch(API + p, { method, headers: H, body: body && JSON.stringify(body) });
  const j = await r.json(); if (!r.ok) throw new Error(`${method} ${p} → ${r.status} ${JSON.stringify(j).slice(0, 300)}`); return j;
};
const ID = '3DtG5rP2K7tA7L8e';

(async () => {
  const w = await api('GET', `/workflows/${ID}`);
  const node = (name) => { const n = w.nodes.find(x => x.name === name); if (!n) throw new Error('missing node ' + name); return n; };

  for (const name of ['HN: find latest thread', 'HN: get thread comments']) {
    const n = node(name);
    Object.assign(n, { onError: 'continueRegularOutput', retryOnFail: true, maxTries: 2, waitBetweenTries: 3000 });
    n.parameters.options = { ...(n.parameters.options || {}), timeout: 60000 };
  }
  // No "who is hiring" thread in the answer (or an error item) → an id that 404s → error item, not a crash.
  node('HN: get thread comments').parameters.url =
    "={{ 'https://hn.algolia.com/api/v1/items/' + ((($json.hits || []).find(h => /who is hiring/i.test(h.title)) || {}).objectID || 'none') }}";
  const norm = node('HN: normalize + filter');
  norm.onError = 'continueRegularOutput';
  norm.parameters.jsCode = norm.parameters.jsCode.replace(
    'const thread = $input.first().json;',
    '// An HN error (Algolia down, no thread) arrives as an item with `error` → no HN jobs, the other sources go on.\nconst thread = $input.first().json || {};');

  const log = node('Log: success');
  log.parameters.columns.value.details =
    "={{ JSON.stringify({ cutoff: $('Get scan window').first().json.cutoff, " +
    "candidates: $('Merge').all().filter(i => i.json.external_id).length, " +
    "failed_sources: $('Fetch source (read-only GET)').all().map((it, i) => it.json.statusCode === 200 && it.json.body ? null : (($('Get active sources').all()[i] || {}).json || {}).name).filter(Boolean), " +
    "hn: (($('HN: get thread comments').first() || {}).json || {}).children ? 'ok' : 'failed' }) }}";

  await api('PUT', `/workflows/${ID}`, { name: w.name, nodes: w.nodes, connections: w.connections, settings: w.settings });
  console.log('job intake updated');
})().catch(e => { console.error(e.message); process.exit(1); });
