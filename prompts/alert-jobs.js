// Jobs from job-alert emails (LinkedIn / Indeed / Drushim / AllJobs) – runs inside the n8n container:
//   node alert-jobs.js run <emails.json>      emails.json = rows of alert_emails {id, site, subject, body_html, body_text}
// Prints ONE JSON line: { ok, error, limit_hit, payload: {emails:[{id, jobs:[...]}]}, usage, stats }
//
// The sites' terms forbid automated collection, so nothing here ever requests a job site: links are only READ from
// the emails the user's dedicated alert mailbox received. This script takes the job links out of each email itself
// (tracking redirects are decoded, not followed); Claude (Haiku, via `claude -p` on the Pro subscription) only says
// which links are job postings and names title / company / location from the text around them. Only extracted
// links can become jobs, so a made-up URL is impossible.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const DOMAINS = { linkedin: 'linkedin.com', indeed: 'indeed.com', drushim: 'drushim.co.il', alljobs: 'alljobs.co.il' };
const MAX_PER_EMAIL = 40;

// ---------- text helpers ----------
const ENT = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', '#39': "'" };
function decodeEntities(s) {
  return String(s)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => safeChar(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => safeChar(Number(n)))
    .replace(/&([a-z]+|#39);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);
}
const safeChar = (n) => (n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ' ');
function htmlToText(html) {
  return decodeEntities(String(html)
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|tr|td|li|h\d|table)>/gi, '\n')
    .replace(/<[^>]+>/g, ' '))
    .replace(/[ \t ​‌‍‎‏]+/g, ' ')
    .replace(/ *\n[\s]*/g, '\n')
    .trim();
}
const oneLine = (s, n) => String(s).replace(/\s+/g, ' ').trim().slice(0, n);

// ---------- links ----------
const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase(); } catch { return ''; } };
const onDomain = (u, site) => { const h = hostOf(u), d = DOMAINS[site]; return !!h && (h === d || h.endsWith('.' + d)); };

/** The href plus every URL hidden in its query (tracking redirects), decoded – never requested. */
function expandUrls(href, depth = 0) {
  const out = [href];
  if (depth > 3) return out;
  let u; try { u = new URL(href); } catch { return out; }
  for (const v of u.searchParams.values()) {
    let d = v; for (let i = 0; i < 2 && /%[0-9a-f]{2}/i.test(d); i++) { try { d = decodeURIComponent(d); } catch { break; } }
    if (/^https?:\/\//i.test(d)) out.push(...expandUrls(d, depth + 1));
  }
  return out;
}

/** Site-specific job id + clean link, or null. */
function jobRef(site, urls) {
  for (const u of urls) {
    if (!onDomain(u, site)) continue;
    let m;
    if (site === 'linkedin' && ((m = u.match(/\/jobs\/view\/(?:[^/?#]*?-)?(\d{6,})/i)) || (m = u.match(/[?&]currentJobId=(\d{6,})/i)))) {
      return { external_id: m[1], url: `https://www.linkedin.com/jobs/view/${m[1]}/` };
    }
    if (site === 'indeed' && (m = u.match(/[?&](?:jk|vjk)=([0-9a-f]{16})\b/i))) {
      const h = hostOf(u);
      const host = /^([a-z]{2}\.|www\.)?indeed\.com$/.test(h) ? h : 'www.indeed.com';
      return { external_id: m[1].toLowerCase(), url: `https://${host}/viewjob?jk=${m[1].toLowerCase()}` };
    }
    if (site === 'drushim' && (m = u.match(/\/job\/(\d{5,})/i))) {
      return { external_id: m[1], url: `https://www.drushim.co.il/job/${m[1]}/` };
    }
    if (site === 'alljobs' && (m = u.match(/[?&]JobID=(\d{4,})/i))) {
      return { external_id: m[1], url: `https://www.alljobs.co.il/Search/UploadSingle.aspx?JobID=${m[1]}` };
    }
  }
  return null;
}

const NOT_JOB = /unsubscribe|optout|opt-out|settings|preferences|privacy|legal|terms|help|support|\/login|signin|\/feed|notifications|mynetwork|messaging|\/profile|\/in\/|app-store|play\.google|apps\.apple|facebook|twitter|instagram/i;

/** Job-link candidates of one email: [{key, site, external_id|null, url, anchor, before, after}] */
function extractCandidates(email) {
  const site = email.site;
  const found = [];
  const html = email.body_html || '';
  if (html) {
    const re = /<a\b[^>]*?\bhref\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi;
    let m;
    while ((m = re.exec(html))) {
      const href = decodeEntities(m[2]).trim();
      found.push({ href, anchor: oneLine(htmlToText(m[3]), 200),
                   before: oneLine(htmlToText(html.slice(Math.max(0, m.index - 600), m.index)).slice(-160), 160),
                   after: oneLine(htmlToText(html.slice(re.lastIndex, re.lastIndex + 1500)), 300) });
    }
  } else if (email.body_text) {
    const t = String(email.body_text), re = /https?:\/\/[^\s<>"')\]]+/g;
    let m;
    while ((m = re.exec(t))) {
      found.push({ href: m[0], anchor: '', before: oneLine(t.slice(Math.max(0, m.index - 200), m.index), 160),
                   after: oneLine(t.slice(re.lastIndex, re.lastIndex + 300), 300) });
    }
  }

  const byKey = new Map();
  for (const f of found) {
    if (!/^https:\/\//i.test(f.href)) continue;
    const urls = expandUrls(f.href);
    if (!urls.some((u) => onDomain(u, site))) continue;              // link to another site
    const ref = jobRef(site, urls);
    if (!ref && (NOT_JOB.test(f.href) || !f.anchor || f.anchor.length < 3)) continue;
    const k = ref ? 'id:' + ref.external_id : 'url:' + f.href;
    const prev = byKey.get(k);
    if (prev) { if (f.anchor.length > prev.anchor.length && !/^(view|apply|see|צפ|הגש)/i.test(f.anchor)) prev.anchor = f.anchor; continue; }
    byKey.set(k, { site, external_id: ref?.external_id ?? null, url: ref?.url ?? f.href, anchor: f.anchor, before: f.before, after: f.after });
  }
  return [...byKey.values()].slice(0, MAX_PER_EMAIL).map((c, i) => ({ key: `${email.id}-${i + 1}`, ...c }));
}

// ---------- prompt / merge ----------
function buildPrompt(emails, candidates) {
  const lines = [`Job-alert emails: ${emails.length}. Links to classify: ${candidates.length}. Return one result per key.`, ''];
  for (const e of emails) {
    const cs = candidates.filter((c) => c.key.startsWith(e.id + '-'));
    if (!cs.length) continue;
    lines.push(`## Email ${e.id} (${e.site}) – subject: ${oneLine(e.subject || '', 160)}`);
    for (const c of cs) {
      lines.push(`### ${c.key}${c.external_id ? ' (job link)' : ''}`, `link text: ${c.anchor || '(none)'}`,
                 `before: ${c.before || '(none)'}`, `after: ${c.after || '(none)'}`, '');
    }
  }
  return lines.join('\n');
}

const fallbackId = (j) => 't:' + crypto.createHash('sha1')
  .update([j.title, j.company, j.location].map((s) => oneLine(s || '', 200).toLowerCase()).join('|')).digest('hex').slice(0, 24);

/** AI results + extracted links → apply payload. Only keys we extracted are used; every email is listed. */
function merge(emails, candidates, results) {
  const byKey = new Map(candidates.map((c) => [c.key, c]));
  const jobsOf = new Map(emails.map((e) => [String(e.id), new Map()]));
  for (const r of results || []) {
    const c = byKey.get(String(r.key));
    if (!c || !r.is_job) continue;
    const title = oneLine(r.title || '', 300);
    if (!title) continue;
    const job = { site: c.site, url: c.url, title, company: oneLine(r.company || '', 200), location: oneLine(r.location || '', 200),
                  snippet: oneLine(r.snippet || '', 1000) };
    job.external_id = c.external_id ?? fallbackId(job);
    jobsOf.get(c.key.split('-')[0])?.set(job.external_id, job);
  }
  return { emails: emails.map((e) => ({ id: e.id, jobs: [...jobsOf.get(String(e.id)).values()] })) };
}

// ---------- CLI ----------
function run(file) {
  const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
  let emails;
  try { emails = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return out({ ok: false, error: 'bad input: ' + e.message }); }
  emails = emails.filter((e) => DOMAINS[e.site]);
  const candidates = emails.flatMap(extractCandidates);
  const stats = { emails: emails.length, links: candidates.length, with_id: candidates.filter((c) => c.external_id).length };
  if (!candidates.length) return out({ ok: true, payload: merge(emails, [], []), usage: null, stats });   // nothing to ask Claude

  const dir = __dirname;
  const sys = ['alert-jobs.system.md'].map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
  const schema = fs.readFileSync(path.join(dir, 'alert-jobs.schema.json'), 'utf8');
  const r = spawnSync('claude', ['-p', '--model', 'haiku', '--effort', 'low', '--output-format', 'json', '--no-session-persistence',
                                 '--tools', '', '--system-prompt', sys, '--json-schema', schema],
                      { input: buildPrompt(emails, candidates), encoding: 'utf8', timeout: 600000, maxBuffer: 32 * 1024 * 1024 });
  let usage = null;
  try {
    if (r.error) throw r.error;
    if (!r.stdout || !r.stdout.trim()) throw new Error('empty output from claude');
    const j = JSON.parse(r.stdout);
    usage = { duration_ms: j.duration_ms, output_tokens: j.usage?.output_tokens, models: Object.keys(j.modelUsage || {}) };
    if (j.is_error) throw new Error(String(j.result || j.subtype || 'claude reported an error'));
    const results = j.structured_output?.results;
    if (!Array.isArray(results)) throw new Error('no results array in claude output');
    const payload = merge(emails, candidates, results);
    out({ ok: true, payload, usage, stats: { ...stats, jobs: payload.emails.reduce((n, e) => n + e.jobs.length, 0) } });
  } catch (e) {
    const error = String(e.message || e).slice(0, 800) + (r.stderr ? ' | ' + String(r.stderr).slice(0, 400) : '');
    out({ ok: false, error, limit_hit: /limit|usage|quota|rate.?limit|429|resets?/i.test(error), usage, stats });
  }
}

if (require.main === module) {
  const [cmd, file] = process.argv.slice(2);
  if (cmd === 'run' && file) run(file);
  else { process.stderr.write('usage: node alert-jobs.js run <emails.json>\n'); process.exit(2); }
}
module.exports = { extractCandidates, expandUrls, jobRef, buildPrompt, merge, htmlToText, DOMAINS };
