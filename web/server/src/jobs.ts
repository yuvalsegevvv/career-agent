import type { FastifyInstance } from 'fastify';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { alertJobRef, classifyJobUrl, matchGreenhouseBoard, type AtsKind, type JobUrlInfo } from '../../shared/jobUrl.js';
import type { AddJobResult, JobDetail, JobRow } from '../../shared/types.js';
import { query } from './db.js';
import { HttpError } from './plans.js';
import { startAiChain } from './run.js';

const N8N = process.env.N8N_WEBHOOK_BASE ?? 'http://localhost:5678/webhook';
const JUNIOR = /\b(junior|jr\.?|entry|graduate|new grad|associate)\b|ג'וניור|ללא ניסיון/i;

// $1 = job id or NULL for all
const JOB_ROWS = `
  SELECT j.id, j.company, j.title, j.location, j.is_remote AS "isRemote", j.source, j.source_name AS "sourceName",
         j.source_url AS url, j.apply_url AS "applyUrl", j.posted_at AS "postedAt", j.fetched_at AS "fetchedAt",
         (j.source = 'manual' OR coalesce((j.raw->>'manual')::boolean, false)) AS manual,
         coalesce(j.raw->>'via' = 'email_alert', false) AS "fromAlert",
         j.processed_at IS NOT NULL AS "skillsDone",
         CASE WHEN s.job_id IS NULL THEN NULL ELSE json_build_object(
           'relevant', s.relevant, 'roleType', s.role_type, 'seniority', s.seniority, 'minYears', s.min_years_required,
           'locationOk', s.location_ok, 'reason', s.reason, 'screenedAt', s.screened_at) END AS screening,
         coalesce((SELECT array_agg(k.name ORDER BY js.importance = 'required' DESC, k.name)
                   FROM job_skills js JOIN skills k ON k.id = js.skill_id WHERE js.job_id = j.id), '{}') AS "topSkills"
  FROM jobs j LEFT JOIN job_screening s ON s.job_id = j.id
  WHERE $1::bigint IS NULL OR j.id = $1
  ORDER BY coalesce(j.posted_at, j.fetched_at) DESC, j.id DESC`;

export const AddJobBody = z.object({
  url: z.string().trim().max(2000).optional().transform((v) => v || undefined),
  company: z.string().trim().max(200).optional().transform((v) => v || undefined),
  title: z.string().trim().max(300).optional().transform((v) => v || undefined),
  location: z.string().trim().max(300).optional().transform((v) => v || undefined),
  text: z.string().trim().max(50000).optional().transform((v) => v || undefined),
});
export type AddJob = z.infer<typeof AddJobBody>;

/** What we will do with an add-job request – pure, so the ToS decisions are unit-tested. */
export type AddPlan =
  | { mode: 'fetch'; ats: AtsKind; board: string; jobId: string; region?: 'eu'; url: string; fallbackText: boolean }
  | { mode: 'text'; url?: string; note?: string }
  | { mode: 'reject'; message: string };

export function planAddJob(body: AddJob, info: JobUrlInfo | null, greenhouseBoards: string[]): AddPlan {
  const hasText = !!body.text && body.text.length >= 80;
  const needText = (why: string): AddPlan => hasText
    ? (body.title && body.company ? { mode: 'text', url: info && info.kind !== 'invalid' ? info.url : undefined, note: why }
      : { mode: 'reject', message: `${why} Please fill in the company and the job title too.` })
    : { mode: 'reject', message: `${why} Paste the job text (at least a few lines), the company and the title.` };

  if (!info) {
    if (hasText && body.title && body.company) return { mode: 'text' };
    return { mode: 'reject', message: 'Give a job link from a supported board, or paste the job text (at least a few lines) with the company and title.' };
  }
  switch (info.kind) {
    case 'invalid': return { mode: 'reject', message: 'That is not a valid http(s) link.' };
    case 'ats': return { mode: 'fetch', ats: info.ats, board: info.board, jobId: info.jobId, region: info.region, url: info.url, fallbackText: hasText };
    case 'ats_unknown_board': {
      const board = matchGreenhouseBoard(info.host, greenhouseBoards);
      return board
        ? { mode: 'fetch', ats: 'greenhouse', board, jobId: info.jobId, url: info.url, fallbackText: hasText }
        : needText(`This company page uses Greenhouse, but its board is not one of the known sources.`);
    }
    case 'blocked': return needText(`${info.site} is never fetched automatically (its terms forbid it).`);
    case 'other': return needText(`${info.host} is not a supported job board, so it is not fetched.`);
  }
}

/** Stable id for a pasted job: its link if given, else a hash of the text. */
export function manualExternalId(url: string | undefined, text: string): string {
  if (url) { const u = new URL(url); u.hash = ''; return 'url:' + u.toString(); }
  return 'text:' + createHash('sha256').update(text.replace(/\s+/g, ' ').trim().toLowerCase()).digest('hex').slice(0, 32);
}

interface FetchedJob {
  source: AtsKind; external_id: string; source_url: string | null; apply_url: string | null; company: string | null;
  title: string; location: string; is_remote: boolean; description: string | null; posted_at: string | null;
}

async function fetchViaN8n(p: Extract<AddPlan, { mode: 'fetch' }>): Promise<{ ok: true; job: FetchedJob } | { ok: false; error: string }> {
  try {
    const res = await fetch(`${N8N}/career/fetch-job`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(30_000),
      body: JSON.stringify({ ats: p.ats, board: p.board, jobId: p.jobId, region: p.region }),
    });
    if (!res.ok) return { ok: false, error: `n8n webhook answered HTTP ${res.status} (is the workflow active?)` };
    return await res.json() as { ok: true; job: FetchedJob } | { ok: false; error: string };
  } catch (e) {
    return { ok: false, error: 'could not reach n8n: ' + (e as Error).message };
  }
}

async function existing(source: string, externalId: string): Promise<number | null> {
  const [r] = await query<{ id: number }>('SELECT id FROM jobs WHERE source = $1 AND external_id = $2', [source, externalId]);
  return r?.id ?? null;
}

async function insertJob(j: Omit<FetchedJob, 'source'> & { source: string; source_name: string | null; raw: object }): Promise<{ id: number; added: boolean }> {
  const [row] = await query<{ id: number }>(`
    INSERT INTO jobs (source, source_name, external_id, source_url, apply_url, company, title, location, is_remote,
                      seniority_hint, description, posted_at, raw)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, coalesce($12::timestamptz, now()), $13)
    ON CONFLICT (source, external_id) DO NOTHING RETURNING id`,
    [j.source, j.source_name, j.external_id, j.source_url, j.apply_url, j.company, j.title, j.location || null, j.is_remote,
     JUNIOR.test(j.title) ? 'junior' : 'unspecified', j.description, j.posted_at, JSON.stringify(j.raw)]);
  if (row) return { id: row.id, added: true };
  return { id: (await existing(j.source, j.external_id))!, added: false };
}

/** Company display name for an ATS board: the name in job_sources if we know the board, else the slug. */
async function boardCompany(ats: AtsKind, board: string): Promise<string | null> {
  const [r] = await query<{ name: string }>(
    `SELECT name FROM job_sources WHERE kind = $1 AND (url ILIKE '%/' || $2 || '/%' OR url ILIKE '%/' || $2 || '?%' OR url ILIKE '%/' || $2)
     ORDER BY id LIMIT 1`, [ats, board]);
  return r?.name ?? null;
}

export async function jobRoutes(app: FastifyInstance) {
  app.get('/api/jobs', async (): Promise<JobRow[]> => query<JobRow>(JOB_ROWS, [null]));

  app.get('/api/jobs/:id', async (req): Promise<JobDetail> => {
    const { id } = z.object({ id: z.coerce.number().int().positive() }).parse(req.params);
    const [row] = await query<JobRow>(JOB_ROWS, [id]);
    if (!row) throw new HttpError(404, 'job not found');
    const [[d], skills] = await Promise.all([
      query<{ description: string | null }>('SELECT description FROM jobs WHERE id = $1', [id]),
      query<JobDetail['skills'][number]>(`
        SELECT k.id, k.name, js.importance, k.status, d.resume_level AS "resumeLevel"
        FROM job_skills js JOIN skills k ON k.id = js.skill_id JOIN skill_demand d ON d.id = k.id
        WHERE js.job_id = $1 ORDER BY js.importance = 'required' DESC, k.name`, [id]),
    ]);
    return { ...row, description: d.description, skills };
  });

  // Add a job by hand: a public ATS link is fetched through n8n; anything else needs the pasted text.
  app.post('/api/jobs/manual', async (req, reply): Promise<AddJobResult> => {
    const body = AddJobBody.parse(req.body);
    const info = body.url ? classifyJobUrl(body.url) : null;
    const boards = (await query<{ url: string }>(`SELECT url FROM job_sources WHERE kind = 'greenhouse'`))
      .map((r) => /\/boards\/([^/]+)\//.exec(r.url)?.[1]).filter((b): b is string => !!b);
    // A job from a job-alert email has no full text: the pasted text (same job link) fills it in and the job is
    // screened again. Company / title are already known, so only the text is needed.
    const ref = info?.kind === 'blocked' ? alertJobRef(info.url) : null;
    if (ref && body.text && body.text.length >= 80) {
      const [hit] = await query<{ id: number }>(
        `SELECT id FROM jobs WHERE source = $1 AND external_id = $2 AND raw->>'via' = 'email_alert'`, [ref.source, ref.externalId]);
      if (hit) {
        const [{ updated }] = await query<{ updated: boolean }>('SELECT add_alert_job_description($1, $2) AS updated', [hit.id, body.text.slice(0, 20000)]);
        if (!updated) return { status: 'exists', jobId: hit.id, via: 'text', note: 'This job from your alert email already has a longer description.' };
        return { status: 'updated', jobId: hit.id, via: 'text', note: 'Added the text to the job from your alert email – it is screened again.',
                 aiStarted: (await startAiChain()).started };
      }
    }
    let plan = planAddJob(body, info, boards);
    if (plan.mode === 'reject') throw new HttpError(400, plan.message);

    let note: string | undefined;
    if (plan.mode === 'fetch') {
      const known = await existing(plan.ats, plan.jobId);
      if (known) return { status: 'exists', jobId: known, via: 'ats', note: 'Already collected.' };
      const got = await fetchViaN8n(plan);
      if (got.ok) {
        const company = (await boardCompany(plan.ats, plan.board)) ?? got.job.company ?? body.company ?? plan.board;
        const r = await insertJob({ ...got.job, company, source_name: company, raw: { manual: true, added_via: 'website', board: plan.board } });
        if (r.added) reply.code(201);
        return { status: r.added ? 'added' : 'exists', jobId: r.id, via: 'ats', aiStarted: r.added && (await startAiChain()).started };
      }
      if (!plan.fallbackText || !body.title || !body.company) {
        throw new HttpError(502, `Could not fetch the job from ${plan.ats}: ${got.error}. Paste the job text, company and title instead.`);
      }
      note = `Fetching from ${plan.ats} failed (${got.error}); saved the pasted text instead.`;
      plan = { mode: 'text', url: plan.url };
    }

    // pasted text
    const text = body.text!;
    const r = await insertJob({
      source: 'manual', source_name: 'Added by hand', external_id: manualExternalId(plan.url, text),
      source_url: plan.url ?? null, apply_url: plan.url ?? null, company: body.company!, title: body.title!,
      location: body.location ?? '', is_remote: /remote/i.test(body.location ?? ''), description: text.slice(0, 20000),
      posted_at: null, raw: { manual: true, added_via: 'website' },
    });
    if (r.added) reply.code(201);
    return { status: r.added ? 'added' : 'exists', jobId: r.id, via: 'text', note: note ?? plan.note,
             aiStarted: r.added && (await startAiChain()).started };
  });
}
