// Builds the n8n workflow "Fetch one job from a public ATS API" (webhook for the website's Add job page).
// usage: node build-fetch-job.js <projectDir> [workflowId]
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const [projectDir, existingId] = process.argv.slice(2);
const env = Object.fromEntries(fs.readFileSync(path.join(projectDir, '.env'), 'utf8').split(/\r?\n/)
  .filter(l => /^\s*[A-Z0-9_]+\s*=/.test(l)).map(l => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^['"]|['"]$/g, '')]; }));

const BUILD = `// Input (from the website): { ats, board, jobId, region }. Only public, keyless ATS job-board APIs are allowed,
// and the URL is built here from validated parts – nothing else can be fetched through this webhook.
const b = $json.body || {};
const ok = (v, re) => typeof v === 'string' && re.test(v);
const SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
let apiUrl = null, error = null;
if (!ok(b.board, SLUG) || !ok(String(b.jobId ?? ''), /^[A-Za-z0-9-]{1,80}$/)) error = 'invalid board or job id';
else if (b.ats === 'greenhouse') apiUrl = 'https://boards-api.greenhouse.io/v1/boards/' + b.board + '/jobs/' + b.jobId;
else if (b.ats === 'lever') apiUrl = 'https://api.' + (b.region === 'eu' ? 'eu.' : '') + 'lever.co/v0/postings/' + b.board + '/' + b.jobId;
else if (b.ats === 'ashby') apiUrl = 'https://api.ashbyhq.com/posting-api/job-board/' + b.board;
else if (b.ats === 'smartrecruiters') apiUrl = 'https://api.smartrecruiters.com/v1/companies/' + b.board + '/postings/' + b.jobId;
else error = 'unsupported ATS: ' + b.ats;
return [{ json: { ats: b.ats, board: b.board, jobId: String(b.jobId ?? ''), apiUrl: apiUrl || 'about:blank', error } }];`;

const NORMALIZE = `// One ATS job → the same shape the weekly intake stores (source = ATS kind, external_id = ATS job id).
const req = $('Build API request').first().json;
const res = $input.first().json;
const fail = (error) => [{ json: { ok: false, error } }];
if (req.error) return fail(req.error);
if (res.error) return fail('fetch failed: ' + (res.error.message || res.error));
if (res.statusCode === 404) return fail('job not found (it may be closed)');
if (res.statusCode !== 200 || !res.body) return fail('ATS API answered HTTP ' + res.statusCode);

const decode = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&#39;|&#x27;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
const text = h => !h ? null : decode(decode(String(h))
  .replace(/<(br|\\/p|\\/div|\\/li|\\/h\\d)[^>]*>/gi, '\\n').replace(/<[^>]+>/g, ' '))
  .replace(/[ \\t]+/g, ' ').replace(/\\n\\s*\\n+/g, '\\n\\n').trim().slice(0, 20000);
const iso = v => { const t = typeof v === 'number' ? v : Date.parse(v); return Number.isFinite(t) ? new Date(t).toISOString() : null; };
let b = res.body;
if (typeof b === 'string') { try { b = JSON.parse(b); } catch { return fail('ATS API did not return JSON'); } }

let j;
if (req.ats === 'greenhouse') {
  j = { id: b.id, url: b.absolute_url, apply: b.absolute_url, company: b.company_name, title: b.title,
        location: b.location?.name || '', remote: /remote/i.test(b.location?.name || ''), posted: iso(b.first_published || b.updated_at), desc: text(b.content) };
} else if (req.ats === 'lever') {
  j = { id: b.id, url: b.hostedUrl, apply: b.applyUrl, company: null, title: b.text,
        location: [...new Set([b.categories?.location, ...(b.categories?.allLocations || [])].filter(Boolean))].join(' / '),
        remote: b.workplaceType === 'remote', posted: iso(b.createdAt),
        desc: [b.descriptionPlain, ...(b.lists || []).map(l => l.text + '\\n' + text(l.content)), b.additionalPlain].filter(Boolean).join('\\n\\n') };
} else if (req.ats === 'ashby') {
  const a = (b.jobs || []).find(x => x.id === req.jobId);
  if (!a) return fail('job not found on this Ashby board (it may be closed)');
  j = { id: a.id, url: a.jobUrl, apply: a.applyUrl, company: null, title: a.title,
        location: [a.location, ...(a.secondaryLocations || []).map(x => x.location || x)].filter(Boolean).join(' / '),
        remote: !!a.isRemote, posted: iso(a.publishedAt), desc: a.descriptionPlain || text(a.descriptionHtml) };
} else if (req.ats === 'smartrecruiters') {
  const s = b.jobAd?.sections || {};
  j = { id: b.id, url: b.postingUrl || ('https://jobs.smartrecruiters.com/' + req.board + '/' + b.id), apply: b.applyUrl || b.postingUrl,
        company: b.company?.name, title: b.name,
        location: b.location?.fullLocation || [b.location?.city, b.location?.country].filter(Boolean).join(', '),
        remote: !!b.location?.remote, posted: iso(b.releasedDate),
        desc: [s.jobDescription?.text, s.qualifications?.text, s.additionalInformation?.text].filter(Boolean).map(text).join('\\n\\n') || null };
}
if (!j || !j.title) return fail('could not read the job from the ATS answer');
return [{ json: { ok: true, job: {
  source: req.ats, external_id: String(j.id), source_url: j.url || null, apply_url: j.apply || j.url || null,
  company: j.company || null, title: String(j.title).trim().slice(0, 300), location: (j.location || '').slice(0, 300),
  is_remote: !!j.remote, description: j.desc ? String(j.desc).slice(0, 20000) : null, posted_at: j.posted,
} } }];`;

const nodes = [
  { name: 'Webhook: POST /career/fetch-job', type: 'n8n-nodes-base.webhook', typeVersion: 2, position: [0, 200],
    webhookId: 'career-fetch-job', parameters: { httpMethod: 'POST', path: 'career/fetch-job', responseMode: 'responseNode', options: {} } },
  { name: 'Build API request', type: 'n8n-nodes-base.code', typeVersion: 2, position: [220, 200],
    parameters: { mode: 'runOnceForAllItems', jsCode: BUILD } },
  { name: 'GET public ATS API', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [440, 200], onError: 'continueRegularOutput',
    parameters: { method: 'GET', url: '={{ $json.apiUrl }}', options: { timeout: 15000, response: { response: { fullResponse: true, neverError: true } } } } },
  { name: 'Normalize job', type: 'n8n-nodes-base.code', typeVersion: 2, position: [660, 200],
    parameters: { mode: 'runOnceForAllItems', jsCode: NORMALIZE } },
  { name: 'Respond to website', type: 'n8n-nodes-base.respondToWebhook', typeVersion: 1.1, position: [880, 200],
    parameters: { respondWith: 'firstIncomingItem', options: {} } },
];
const order = nodes.map(n => n.name);
const connections = Object.fromEntries(order.slice(0, -1).map((n, i) => [n, { main: [[{ node: order[i + 1], type: 'main', index: 0 }]] }]));
const body = { name: 'Website – fetch one job from a public ATS API (webhook)', nodes: nodes.map((n, i) => ({ id: 'fetchjob-' + (i + 1), ...n })),
  connections, settings: { executionOrder: 'v1', timezone: 'Asia/Jerusalem' } };

const base = 'http://localhost:5678/api/v1/workflows';
const headers = { 'X-N8N-API-KEY': env.N8N_API_KEY, 'Content-Type': 'application/json' };
(async () => {
  let r = await fetch(base + (existingId ? '/' + existingId : ''), { method: existingId ? 'PUT' : 'POST', headers, body: JSON.stringify(body) });
  const w = await r.json();
  if (!w.id) { console.log(r.status, JSON.stringify(w).slice(0, 800)); return; }
  r = await fetch(`${base}/${w.id}/activate`, { method: 'POST', headers });
  const a = await r.json();
  console.log(`fetch-job workflow id=${w.id} active=${a.active ?? JSON.stringify(a).slice(0, 300)}`);
})();
