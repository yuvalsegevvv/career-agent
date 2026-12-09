// Builds ONE document that shows and explains every n8n workflow, from workflows/*.json (run export-workflows.js first):
//   docs/career-agent-workflows.html  – cover + system overview, then per workflow: summary, the canvas (drawn from the
//                                       real node positions, sticky notes and connections), and every step with its nodes
//   docs/career-agent-workflows.pdf   – the same, printed by Microsoft Edge (headless) if it is installed
// The explanations are the canvas notes written by tools/describe-workflows.js (overview note, numbered sections,
// node notes), plus details read from each node (schedule, webhook path, SQL, command, called workflow, ...).
// usage (repo root): node tools/export-workflows.js && node tools/build-workflow-docs.js
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const root = path.join(__dirname, '..');
const srcDir = path.join(root, 'workflows'), outHtml = path.join(root, 'docs', 'career-agent-workflows.html');
const outPdf = outHtml.replace(/\.html$/, '.pdf');

const ORDER = ['career-pipeline', 'job-intake-weekly', 'ai-resume-skills', 'ai-alert-jobs', 'ai-job-screening', 'ai-job-skills',
  'hot-job-alert', 'ai-skill-ease', 'ai-weekly-plan', 'discord-notices', 'catch-up-check', 'discord-reminders',
  'job-alert-emails', 'website-fetch-job', 'test-claude-p'];
const wfs = fs.readdirSync(srcDir).filter(f => f.endsWith('.json'))
  .sort((a, b) => ((ORDER.indexOf(a.slice(0, -5)) + 1) || 99) - ((ORDER.indexOf(b.slice(0, -5)) + 1) || 99))
  .map(f => ({ file: f, ...JSON.parse(fs.readFileSync(path.join(srcDir, f), 'utf8')) }));
const byId = Object.fromEntries(wfs.map(w => [w.id, w]));
const short = (w) => w.name.split(' – ')[0];

// ---------- helpers ----------
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const inline = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
  .replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>');
const md = (s) => {                       // tiny markdown: headings, bullets, bold, italic, code
  const out = []; let list = false;
  for (const line of String(s).split('\n')) {
    const b = line.match(/^\s*(?:[•\-*]|\d+[.)])\s+(.*)$/);
    if (b) { if (!list) { out.push('<ul>'); list = true; } out.push(`<li>${inline(b[1])}</li>`); continue; }
    if (list) { out.push('</ul>'); list = false; }
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) out.push(`<h5>${inline(h[2])}</h5>`); else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  if (list) out.push('</ul>');
  return out.join('');
};
const oneLine = (s, n = 160) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const isSticky = (n) => n.type.endsWith('stickyNote');
const isTrigger = (n) => /Trigger$|\.webhook$|emailReadImap$/.test(n.type);
const kind = (n) => n.type.split('.').pop();
const isClaude = (n) => kind(n) === 'executeCommand' && /claude|alert-jobs\.js/.test(n.parameters.command || '');

const TYPE = {
  scheduleTrigger: ['⏰', 'Schedule trigger'], manualTrigger: ['▶', 'Manual trigger'], webhook: ['🔗', 'Webhook trigger'],
  executeWorkflowTrigger: ['↘', 'Called by another workflow'], n8nTrigger: ['⚡', 'n8n started trigger'],
  emailReadImap: ['✉', 'Email (IMAP) trigger'], postgres: ['🐘', 'Postgres'], code: ['{ }', 'Code (JavaScript)'],
  convertToFile: ['📄', 'Convert to file'], readWriteFile: ['💾', 'Read/write file'], executeCommand: ['>_', 'Execute command'],
  if: ['◇', 'IF (condition)'], splitOut: ['⫶', 'Split out'], extractFromFile: ['📄', 'Extract from file'], noOp: ['○', 'No operation (end)'],
  executeWorkflow: ['↗', 'Execute workflow'], httpRequest: ['🌐', 'HTTP request'], merge: ['⋈', 'Merge'],
  respondToWebhook: ['↩', 'Respond to webhook'],
};
const typeOf = (n) => TYPE[kind(n)] || ['•', kind(n)];

const cronText = (n) => (n.parameters?.rule?.interval || []).map(i => i.field === 'cronExpression' ? i.expression : JSON.stringify(i)).join(', ');
const CRON = { '30 10,16 * * 0-4': 'Sun–Thu at 10:30 and 16:00', '5-55/10 * * * *': 'every 10 minutes (:05, :15, …)',
  '0 10 * * 1,3': 'Mon and Wed at 10:00', '0 8 * * 5': 'Fri at 08:00' };
const triggerText = (n) => {
  const k = kind(n);
  if (k === 'scheduleTrigger') { const c = cronText(n); return `Schedule – ${CRON[c] || 'cron ' + c}`; }
  if (k === 'webhook') return `Webhook ${n.parameters.httpMethod || 'GET'} /webhook/${n.parameters.path}`;
  if (k === 'executeWorkflowTrigger') return 'Called by another workflow';
  if (k === 'manualTrigger') return 'Manual (test button in the editor)';
  if (k === 'n8nTrigger') return 'When n8n starts';
  if (k === 'emailReadImap') return 'New email in the job-alert mailbox (IMAP)';
  return typeOf(n)[1];
};
const sqlSummary = (q) => {
  const s = String(q || '').replace(/--[^\n]*/g, ' ');
  const verbs = [...new Set((s.match(/\b(SELECT|INSERT INTO|UPDATE|DELETE FROM|WITH)\b/gi) || []).map(v => v.toUpperCase()))];
  const tables = [...new Set([...s.matchAll(/\b(?:FROM|JOIN|INTO|UPDATE)\s+([a-z_][a-z0-9_]*)\s*(?![a-z0-9_]*\()/gi)].map(m => m[1])
    .filter(t => !/^(select|lateral|jsonb_to_recordset|jsonb_array_elements|unnest|generate_series|x|t|r|v)$/i.test(t)))];
  return { verbs, tables };
};
const nodeDetail = (n) => {
  const p = n.parameters || {}, k = kind(n);
  if (isTrigger(n)) return esc(triggerText(n));
  if (k === 'postgres') {
    if (p.operation && p.operation !== 'executeQuery') return `Postgres <b>${esc(p.operation)}</b> on table <code>${esc(p.table?.value || p.table || '')}</code>`;
    const { verbs, tables } = sqlSummary(p.query);
    return `SQL ${esc(verbs.join(' / ') || 'query')}${tables.length ? ' – tables/views: ' + tables.slice(0, 8).map(t => `<code>${esc(t)}</code>`).join(', ') : ''}`;
  }
  if (k === 'executeCommand') {
    const c = p.command || '';
    const model = (c.match(/--model\s+(\w+)/) || [])[1], effort = (c.match(/--effort\s+(\w+)/) || [])[1];
    if (/claude\s+-p/.test(c)) return `Runs <b>Claude Code</b> headless (<code>claude -p</code>${model ? `, model ${esc(model)}` : ''}${effort ? `, effort ${esc(effort)}` : ''}) on the Pro subscription`;
    const script = (c.match(/\/prompts\/([\w.-]+\.js)/) || [])[1];
    return script ? `Runs the script <code>prompts/${esc(script)}</code>${/claude/.test(c) || script === 'alert-jobs.js' ? ' (calls Claude only when needed)' : ''}` : `Shell: <code>${esc(oneLine(c, 90))}</code>`;
  }
  if (k === 'executeWorkflow') { const t = byId[p.workflowId?.value]; return `Starts the workflow <b>${esc(t ? short(t) : p.workflowId?.value)}</b> and waits for it`; }
  if (k === 'httpRequest') return `${esc(p.method || 'GET')} <code>${esc(oneLine(String(p.url || '').replace(/^=/, ''), 90))}</code>`;
  if (k === 'readWriteFile') return `${p.operation === 'write' ? 'Writes' : 'Reads'} <code>${esc(oneLine(String(p.fileName || p.fileSelector || '').replace(/^=/, ''), 80))}</code>`;
  if (k === 'code') { const first = String(p.jsCode || '').split('\n').find(l => l.trim().startsWith('//')); return first ? esc(first.replace(/^\s*\/\/\s*/, '')) : 'JavaScript code'; }
  if (k === 'respondToWebhook') return 'Answers the website request';
  if (k === 'if') return 'Checks a condition → <i>true</i> / <i>false</i> branch';
  if (k === 'noOp') return 'Nothing to do – the run ends here';
  return esc(typeOf(n)[1]);
};

// ---------- canvas (SVG) ----------
const STICKY = { 1: ['#fff5cc', '#e9d47a'], 2: ['#ffe6d5', '#f0b48a'], 3: ['#ffe1e1', '#ec9d9d'], 4: ['#e1f4e4', '#93cf9e'],
  5: ['#e0edff', '#97baf0'], 6: ['#efe6ff', '#bba2ee'], 7: ['#eeeeee', '#c4c4c4'] };
const NODE = 100;
const wrap = (s, max) => { const words = String(s).split(' '), lines = []; let cur = '';
  for (const w of words) { if ((cur + ' ' + w).trim().length > max && cur) { lines.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); }
  if (cur) lines.push(cur); return lines.slice(0, 3); };
const canvas = (w) => {
  const nodes = w.nodes.filter(n => !isSticky(n)), stickies = w.nodes.filter(isSticky);
  const box = { x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity };
  const grow = (x, y, ww, hh) => { box.x1 = Math.min(box.x1, x); box.y1 = Math.min(box.y1, y); box.x2 = Math.max(box.x2, x + ww); box.y2 = Math.max(box.y2, y + hh); };
  stickies.forEach(s => grow(s.position[0], s.position[1], s.parameters.width || 240, s.parameters.height || 160));
  nodes.forEach(n => grow(n.position[0] - 30, n.position[1], NODE + 60, NODE + 95));
  const pad = 30, X = box.x1 - pad, Y = box.y1 - pad, W = box.x2 - box.x1 + 2 * pad, Hh = box.y2 - box.y1 + 2 * pad;
  const out = [`<svg class="canvas" viewBox="${X} ${Y} ${W} ${Hh}" xmlns="http://www.w3.org/2000/svg">`,
    `<defs><pattern id="dots" width="20" height="20" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r="1" fill="#d9d9de"/></pattern>` +
    `<marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="#8a8a95"/></marker></defs>`,
    `<rect x="${X}" y="${Y}" width="${W}" height="${Hh}" fill="#fafafb"/><rect x="${X}" y="${Y}" width="${W}" height="${Hh}" fill="url(#dots)"/>`];
  for (const s of stickies) {
    const [bg, br] = STICKY[s.parameters.color] || STICKY[1], [x, y] = s.position, sw = s.parameters.width || 240, sh = s.parameters.height || 160;
    out.push(`<rect x="${x}" y="${y}" width="${sw}" height="${sh}" rx="8" fill="${bg}" stroke="${br}"/>`);
    const title = (String(s.parameters.content).split('\n')[0] || '').replace(/^#+\s*/, '').replace(/\*\*/g, '');
    const big = /^##\s/.test(s.parameters.content);
    wrap(title, Math.max(10, Math.floor(sw / (big ? 15 : 12)))).slice(0, 2).forEach((l, i) =>
      out.push(`<text x="${x + 12}" y="${y + 30 + i * (big ? 30 : 25)}" class="${big ? 'st-big' : 'st'}">${esc(l)}</text>`));
  }
  const pos = Object.fromEntries(nodes.map(n => [n.name, n]));
  for (const [src, conn] of Object.entries(w.connections || {})) {
    const a = pos[src]; if (!a) continue;
    const outs = conn.main || [];
    outs.forEach((targets, oi) => (targets || []).forEach(t => {
      const b = pos[t.node]; if (!b) return;
      const x1 = a.position[0] + NODE, y1 = a.position[1] + NODE * (oi + 1) / (outs.length + 1);
      const nIn = kind(b) === 'merge' ? 2 : 1;
      const x2 = b.position[0], y2 = b.position[1] + NODE * ((t.index || 0) + 1) / (nIn + 1);
      const dx = Math.max(60, Math.abs(x2 - x1) / 2);
      out.push(`<path d="M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2 - 2},${y2}" fill="none" stroke="#8a8a95" stroke-width="2" marker-end="url(#arr)"/>`);
      if (kind(a) === 'if' && outs.length > 1) out.push(`<text x="${x1 + 8}" y="${y1 - 5}" class="lbl">${oi === 0 ? 'true' : 'false'}</text>`);
    }));
  }
  for (const n of nodes) {
    const [x, y] = n.position, [icon] = typeOf(n), trig = isTrigger(n), ai = isClaude(n);
    const stroke = ai ? '#7c4dff' : trig ? '#ff6d5a' : '#b9b9c3';
    out.push(trig
      ? `<path d="M${x + 40},${y} H${x + NODE - 8} Q${x + NODE},${y} ${x + NODE},${y + 8} V${y + NODE - 8} Q${x + NODE},${y + NODE} ${x + NODE - 8},${y + NODE} H${x + 40} A40,50 0 0 1 ${x + 40},${y} z" fill="#fff" stroke="${stroke}" stroke-width="2.5"/>`
      : `<rect x="${x}" y="${y}" width="${NODE}" height="${NODE}" rx="10" fill="${ai ? '#f4efff' : '#fff'}" stroke="${stroke}" stroke-width="${ai ? 3 : 2}"/>`);
    out.push(`<text x="${x + NODE / 2}" y="${y + NODE / 2 + 12}" class="ic">${esc(icon)}</text>`);
    if (n.disabled) out.push(`<text x="${x + NODE / 2}" y="${y + 18}" class="lbl" text-anchor="middle">disabled</text>`);
    const lines = wrap(n.name, 15);
    lines.forEach((l, i) => out.push(`<text x="${x + NODE / 2}" y="${y + NODE + 22 + i * 20}" class="nm">${esc(l)}</text>`));
    if (n.notes && n.notesInFlow) out.push(`<text x="${x + NODE / 2}" y="${y + NODE + 26 + lines.length * 20}" class="nt">${esc(oneLine(n.notes, 24))}</text>`);
  }
  out.push('</svg>');
  return out.join('');
};

// ---------- per-workflow text ----------
const calls = [];
for (const w of wfs) for (const n of w.nodes) if (kind(n) === 'executeWorkflow' && byId[n.parameters?.workflowId?.value])
  calls.push({ from: w, to: byId[n.parameters.workflowId.value], node: n.name, x: n.position[0] });
const AI_INFO = { 'ai-job-screening.json': 'prompts/job-filter.*', 'ai-job-skills.json': 'prompts/job-skills.* + skills-common.md',
  'ai-resume-skills.json': 'prompts/resume-skills.* + skills-common.md', 'ai-skill-ease.json': 'prompts/skill-ease.*',
  'ai-weekly-plan.json': 'prompts/weekly-plan.* (+ check-reading-urls.js, finish-plan.js)', 'ai-alert-jobs.json': 'prompts/alert-jobs.* (+ alert-jobs.js)',
  'test-claude-p.json': 'inline test prompt' };

const section = (w, i) => {
  const nodes = w.nodes.filter(n => !isSticky(n)), stickies = w.nodes.filter(isSticky);
  const overview = stickies.find(s => /^##\s/.test(s.parameters.content));
  const secs = stickies.filter(s => s !== overview).map(s => ({ s, nodes: [] }))
    .sort((a, b) => (a.s.parameters.content.match(/[①-⑩]/)?.[0] || 'z').localeCompare(b.s.parameters.content.match(/[①-⑩]/)?.[0] || 'z') || a.s.position[0] - b.s.position[0]);
  const loose = [];
  for (const n of nodes) {
    const cx = n.position[0] + NODE / 2, cy = n.position[1] + NODE / 2;
    const hit = secs.filter(({ s }) => cx >= s.position[0] && cx <= s.position[0] + s.parameters.width && cy >= s.position[1] && cy <= s.position[1] + s.parameters.height)
      .sort((a, b) => a.s.parameters.width * a.s.parameters.height - b.s.parameters.width * b.s.parameters.height)[0];
    (hit ? hit.nodes : loose).push(n);
  }
  const nodeRows = (list) => list.sort((a, b) => a.position[0] - b.position[0] || a.position[1] - b.position[1]).map(n =>
    `<tr class="${isClaude(n) ? 'ai' : ''}"><td class="ic2">${esc(typeOf(n)[0])}</td><td><b>${esc(n.name)}</b><div class="ty">${esc(typeOf(n)[1])}${n.disabled ? ' · disabled' : ''}</div></td>` +
    `<td>${nodeDetail(n)}${n.notes ? `<div class="note">${esc(n.notes)}</div>` : ''}</td></tr>`).join('');
  const steps = secs.map(({ s, nodes: ns }) => {
    const [title, ...rest] = String(s.parameters.content).split('\n');
    const [bg, br] = STICKY[s.parameters.color] || STICKY[1];
    return `<div class="step" style="border-left-color:${br};background:${bg}"><h4>${inline(title.replace(/^#+\s*/, ''))}</h4>${md(rest.join('\n'))}` +
      (ns.length ? `<table class="nodes">${nodeRows(ns)}</table>` : '') + '</div>';
  }).join('') + (loose.length ? `<div class="step" style="border-left-color:#c4c4c4;background:#f6f6f6"><h4>Other nodes</h4><table class="nodes">${nodeRows(loose)}</table></div>` : '');
  const trig = nodes.filter(isTrigger).map(triggerText);
  const calledBy = calls.filter(c => c.to === w).map(c => short(c.from)), callsOut = calls.filter(c => c.from === w).sort((a, b) => a.x - b.x).map(c => short(c.to));
  const claude = nodes.some(isClaude), viaSteps = calls.some(c => c.from === w && c.to.nodes.some(isClaude));
  const [ovTitle, ...ovRest] = overview ? String(overview.parameters.content).split('\n') : [w.name];
  return `<section class="wf">
  <div class="wf-head"><span class="num">${i + 1}</span><h2>${esc(w.name)}</h2></div>
  <table class="facts">
    <tr><th>Status</th><td>${w.active ? '<span class="on">active</span>' : '<span class="off">inactive (kept for testing)</span>'} · ${nodes.length} nodes · id <code>${esc(w.id)}</code> · file <code>workflows/${esc(w.file)}</code></td></tr>
    <tr><th>Starts by</th><td>${trig.map(esc).join('<br>')}</td></tr>
    ${calledBy.length ? `<tr><th>Started by</th><td>${[...new Set(calledBy)].map(esc).join(', ')}</td></tr>` : ''}
    ${callsOut.length ? `<tr><th>Starts</th><td>${callsOut.map(esc).join(' → ')}</td></tr>` : ''}
    <tr><th>Claude (AI)</th><td>${claude ? `yes – one batched <code>claude -p</code> call only when there is waiting work${AI_INFO[w.file] ? `; prompt + schema: <code>${esc(AI_INFO[w.file])}</code>` : ''}` : viaSteps ? 'not itself – the workflows it starts call Claude when they have waiting work' : 'no – plain logic / SQL'}</td></tr>
  </table>
  <div class="overview">${md(ovRest.join('\n')) || ''}</div>
  <div class="canvas-wrap">${canvas(w)}</div>
  <p class="legend"><span class="lg trig"></span> trigger &nbsp; <span class="lg ai"></span> Claude call &nbsp; <span class="lg nd"></span> other node &nbsp; coloured boxes = the step sections below (same colours as in n8n)</p>
  <h3>Step by step</h3>
  ${steps}
</section>`;
};

// ---------- whole document ----------
const totalNodes = wfs.reduce((n, w) => n + w.nodes.filter(x => !isSticky(x)).length, 0);
const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Career Agent – n8n workflows</title><style>
@page { size: A4 landscape; margin: 12mm 12mm 14mm; }
* { box-sizing: border-box; }
body { font: 10.5pt/1.45 "Segoe UI", system-ui, sans-serif; color: #1d1d24; margin: 0; }
h1 { font-size: 26pt; margin: 0 0 4mm; } h2 { font-size: 16pt; margin: 0; } h3 { font-size: 12.5pt; margin: 6mm 0 2mm; }
h4 { margin: 0 0 1.5mm; font-size: 11pt; } h5 { margin: 1mm 0; font-size: 11pt; }
p { margin: 1mm 0; } ul { margin: 1mm 0 1mm 5mm; padding: 0; } code { font: 9pt Consolas, monospace; background: #f0f0f4; padding: 0 3px; border-radius: 3px; }
.cover { page-break-after: always; }
.sub { color: #555; font-size: 12pt; margin-bottom: 6mm; }
table { border-collapse: collapse; width: 100%; }
.toc td, .toc th { border-bottom: 1px solid #e3e3ea; padding: 1.6mm 2mm; text-align: left; vertical-align: top; }
.toc th { background: #f3f3f7; font-size: 9.5pt; }
.flow { background: #f6f6fa; border: 1px solid #e3e3ea; border-radius: 6px; padding: 3mm 4mm; margin: 4mm 0; columns: 2; font-size: 10pt; }
.wf { page-break-before: always; }
.wf-head { display: flex; align-items: center; gap: 3mm; margin-bottom: 3mm; }
.num { background: #ff6d5a; color: #fff; border-radius: 50%; width: 9mm; height: 9mm; display: inline-flex; align-items: center; justify-content: center; font-weight: 700; flex: none; }
.facts th { width: 26mm; text-align: left; color: #666; font-weight: 600; vertical-align: top; padding: 0.8mm 2mm 0.8mm 0; }
.facts td { padding: 0.8mm 0; }
.on { color: #18794e; font-weight: 600; } .off { color: #a15c00; font-weight: 600; }
.overview { margin: 3mm 0; padding: 2.5mm 4mm; background: #fff8dc; border-left: 4px solid #e9d47a; border-radius: 4px; }
.canvas-wrap { border: 1px solid #e3e3ea; border-radius: 6px; overflow: hidden; page-break-inside: avoid; }
svg.canvas { display: block; width: 100%; max-height: 120mm; }
svg text { font-family: "Segoe UI", sans-serif; }
.st { font-size: 21px; font-weight: 700; fill: #333; } .st-big { font-size: 26px; font-weight: 700; fill: #222; }
.nm { font-size: 16.5px; text-anchor: middle; fill: #222; font-weight: 600; } .nt { font-size: 14px; text-anchor: middle; fill: #777; font-style: italic; }
.ic { font-size: 34px; text-anchor: middle; fill: #444; font-family: "Segoe UI Emoji", "Segoe UI Symbol", sans-serif; }
.lbl { font-size: 14px; fill: #666; }
.legend { font-size: 8.5pt; color: #666; margin: 1.5mm 0 0; }
.lg { display: inline-block; width: 10px; height: 10px; border: 2px solid; border-radius: 3px; vertical-align: -1px; }
.lg.trig { border-color: #ff6d5a; } .lg.ai { border-color: #7c4dff; background: #f4efff; } .lg.nd { border-color: #b9b9c3; }
.step { border-left: 5px solid; border-radius: 4px; padding: 2.5mm 4mm; margin: 2.5mm 0; page-break-inside: avoid; }
.nodes { margin-top: 2mm; background: rgba(255,255,255,.75); border-radius: 4px; }
.nodes td { padding: 1.2mm 2mm; border-top: 1px solid rgba(0,0,0,.07); vertical-align: top; font-size: 9.5pt; }
.nodes td:nth-child(2) { width: 62mm; } .ic2 { width: 9mm; text-align: center; font-family: "Segoe UI Emoji", sans-serif; font-size: 12pt; }
.nodes tr.ai td { background: #f4efff; }
.ty { color: #777; font-size: 8.5pt; } .note { color: #555; font-style: italic; font-size: 9pt; margin-top: 0.5mm; }
</style></head><body>
<div class="cover">
  <h1>Career Agent – the n8n automation</h1>
  <div class="sub">${wfs.length} workflows · ${totalNodes} nodes · generated ${new Date().toISOString().slice(0, 10)} from <code>workflows/*.json</code> by <code>tools/build-workflow-docs.js</code></div>
  <p>A self-hosted system (n8n + PostgreSQL + a small website, all in Docker) that collects junior software jobs only from
  ToS-compliant sources (public ATS job-board APIs, Hacker News, job-alert emails, pasted links), extracts the skills
  they ask for, compares them with the resume, ranks the skills worth learning (AI-assisted-coding skills first) and builds
  a weekly plan with a hands-on quest, a no-AI coding quest, readings and videos. AI work runs through
  <code>claude -p</code> (Claude Code headless) on a Claude Pro subscription – no API key, no paid services.
  Every AI step works from a <b>backlog</b>: it calls Claude only when work is waiting, and if a call fails (usage limit,
  bad answer, PC off) nothing is lost – the work simply waits for the next run.</p>
  <div class="flow"><b>Who starts whom</b><br>${calls.map(c => `${esc(short(c.from))} → <i>${esc(c.node)}</i> → <b>${esc(short(c.to))}</b>`).join('<br>')}</div>
  <table class="toc"><tr><th>#</th><th>Workflow</th><th>Starts by</th><th>Claude</th></tr>
  ${wfs.map((w, i) => `<tr><td>${i + 1}</td><td><b>${esc(w.name)}</b>${w.active ? '' : ' <span class="off">(inactive)</span>'}</td>` +
    `<td>${w.nodes.filter(isTrigger).map(n => esc(triggerText(n))).join('<br>')}</td><td>${w.nodes.some(isClaude) ? 'yes' : '–'}</td></tr>`).join('')}
  </table>
</div>
${wfs.map(section).join('\n')}
</body></html>`;

fs.writeFileSync(outHtml, html);
console.log(`html: ${path.relative(root, outHtml)} (${wfs.length} workflows, ${totalNodes} nodes)`);

const edge = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe']
  .find(p => fs.existsSync(p));
if (!edge) { console.log('Edge not found – open the HTML and print it to PDF.'); process.exit(0); }
execFileSync(edge, ['--headless=new', '--disable-gpu', '--no-pdf-header-footer', `--print-to-pdf=${outPdf}`,
  'file:///' + outHtml.replace(/\\/g, '/')], { stdio: 'ignore', timeout: 120000 });
console.log(`pdf:  ${path.relative(root, outPdf)} (${Math.round(fs.statSync(outPdf).size / 1024)} KB)`);
