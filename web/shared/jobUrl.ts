// Decides what to do with a job link the user pastes (used by the API and, for live hints, by the form).
// ToS rule (CLAUDE.md): only public, keyless ATS job-board APIs are ever fetched. Every other site – and
// explicitly LinkedIn, Indeed, Drushim, AllJobs, Facebook – is never fetched; the user pastes the text.

export type AtsKind = 'greenhouse' | 'lever' | 'ashby' | 'smartrecruiters';

export type JobUrlInfo =
  | { kind: 'ats'; ats: AtsKind; board: string; jobId: string; region?: 'eu'; url: string }
  | { kind: 'ats_unknown_board'; ats: 'greenhouse'; jobId: string; host: string; url: string }   // company site with ?gh_jid=
  | { kind: 'blocked'; site: string; url: string }
  | { kind: 'other'; host: string; url: string }
  | { kind: 'invalid' };

const BLOCKED: [RegExp, string][] = [
  [/(^|\.)linkedin\.com$/, 'LinkedIn'],
  [/(^|\.)indeed\.[a-z.]+$/, 'Indeed'],
  [/(^|\.)drushim\.co\.il$/, 'Drushim'],
  [/(^|\.)alljobs\.co\.il$/, 'AllJobs'],
  [/(^|\.)(facebook\.com|fb\.com|fb\.me)$/, 'Facebook'],
];

const SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function classifyJobUrl(raw: string): JobUrlInfo {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return { kind: 'invalid' }; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { kind: 'invalid' };
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  const parts = u.pathname.split('/').filter(Boolean);
  const url = u.toString();

  for (const [re, site] of BLOCKED) if (re.test(host)) return { kind: 'blocked', site, url };

  // Greenhouse: boards.greenhouse.io/<board>/jobs/<id>, job-boards(.eu).greenhouse.io/..., embed/job_app?for=&token=
  if (/^(job-)?boards(\.eu)?\.greenhouse\.io$/.test(host)) {
    if (parts[0] === 'embed') {
      const board = u.searchParams.get('for') ?? '', id = u.searchParams.get('token') ?? '';
      if (SLUG.test(board) && /^\d+$/.test(id)) return { kind: 'ats', ats: 'greenhouse', board, jobId: id, url };
    }
    if (parts.length >= 3 && parts[1] === 'jobs' && SLUG.test(parts[0]) && /^\d+$/.test(parts[2])) {
      return { kind: 'ats', ats: 'greenhouse', board: parts[0], jobId: parts[2], url };
    }
    return { kind: 'other', host, url };
  }
  // Lever: jobs(.eu).lever.co/<company>/<uuid>(/apply)
  if (/^jobs(\.eu)?\.lever\.co$/.test(host) && parts.length >= 2 && SLUG.test(parts[0]) && UUID.test(parts[1])) {
    return { kind: 'ats', ats: 'lever', board: parts[0], jobId: parts[1].toLowerCase(), url, ...(host.startsWith('jobs.eu.') ? { region: 'eu' as const } : {}) };
  }
  // Ashby: jobs.ashbyhq.com/<org>/<uuid>(/application)
  if (host === 'jobs.ashbyhq.com' && parts.length >= 2 && SLUG.test(parts[0]) && UUID.test(parts[1])) {
    return { kind: 'ats', ats: 'ashby', board: parts[0], jobId: parts[1].toLowerCase(), url };
  }
  // SmartRecruiters: jobs.smartrecruiters.com/<Company>/<numeric id>(-slug)
  if (host === 'jobs.smartrecruiters.com' && parts.length >= 2 && SLUG.test(parts[0])) {
    const m = /^(\d{6,})/.exec(parts[1]);
    if (m) return { kind: 'ats', ats: 'smartrecruiters', board: parts[0], jobId: m[1], url };
  }
  // Company career page that embeds Greenhouse: ...?gh_jid=<id> (board is matched later against known sources)
  const gh = u.searchParams.get('gh_jid');
  if (gh && /^\d+$/.test(gh)) return { kind: 'ats_unknown_board', ats: 'greenhouse', jobId: gh, host, url };

  return { kind: 'other', host, url };
}

/**
 * Job id of a LinkedIn / Indeed / Drushim / AllJobs posting link, as the job-alert email intake stores it
 * (jobs.source + external_id; same patterns as prompts/alert-jobs.js). Only parses the link – never fetched.
 */
export function alertJobRef(raw: string): { source: 'linkedin' | 'indeed' | 'drushim' | 'alljobs'; externalId: string } | null {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return null; }
  const host = u.hostname.toLowerCase(), s = u.toString();
  let m: RegExpMatchArray | null;
  if (/(^|\.)linkedin\.com$/.test(host) && ((m = s.match(/\/jobs\/view\/(?:[^/?#]*?-)?(\d{6,})/i)) || (m = s.match(/[?&]currentJobId=(\d{6,})/i)))) {
    return { source: 'linkedin', externalId: m[1] };
  }
  if (/(^|\.)indeed\.com$/.test(host) && (m = s.match(/[?&](?:jk|vjk)=([0-9a-f]{16})\b/i))) return { source: 'indeed', externalId: m[1].toLowerCase() };
  if (/(^|\.)drushim\.co\.il$/.test(host) && (m = s.match(/\/job\/(\d{5,})/i))) return { source: 'drushim', externalId: m[1] };
  if (/(^|\.)alljobs\.co\.il$/.test(host) && (m = s.match(/[?&]JobID=(\d{4,})/i))) return { source: 'alljobs', externalId: m[1] };
  return null;
}

/** For a company site with ?gh_jid=: the known Greenhouse board whose slug appears in the host (riskified.com → riskified). */
export function matchGreenhouseBoard(host: string, boards: string[]): string | null {
  const h = host.toLowerCase().replace(/[^a-z0-9]/g, '');
  const hits = boards.filter((b) => b.length >= 3 && h.includes(b.toLowerCase().replace(/[^a-z0-9]/g, '')));
  return hits.sort((a, b) => b.length - a.length)[0] ?? null;
}
