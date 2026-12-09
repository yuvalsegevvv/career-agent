import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  PRACTICE_STATUSES, SKILL_STATUSES,
  type PracticeItem, type PracticeResponse, type PracticeSuggestion, type SkillDetail, type SkillRow,
} from '../../shared/types.js';
import { inTransaction, query } from './db.js';
import { HttpError } from './plans.js';

// One row per skill: demand, resume level, ease, ranking (if a candidate) and the active practice item.
// $1 = skill id or NULL for all.
const SKILL_ROWS = `
  WITH ranked AS (
    SELECT id, kind, score, recently_planned,
           row_number() OVER (ORDER BY score DESC, companies_all DESC, name) AS rank
    FROM skill_priorities)
  SELECT d.id, d.name, d.category, d.status, k.status_updated_at AS "statusUpdatedAt",
         d.ai_workflow_relevance AS "aiRelevance",
         d.companies_all AS "companiesAll", d.companies_relevant AS "companiesRelevant",
         d.jobs_all AS "jobsAll", d.jobs_required AS "jobsRequired", d.resume_level AS "resumeLevel",
         a.ease, a.note AS "easeNote",
         r.kind, r.score, r.rank, r.recently_planned AS "recentlyPlanned",
         sp.id AS "practiceId", sp.kind AS "practiceKind", sp.status AS "practiceStatus",
         k.notes, k.notes_updated_at AS "notesUpdatedAt"
  FROM skill_demand d
  JOIN skills k ON k.id = d.id
  LEFT JOIN skill_assessment a ON a.skill_id = d.id
  LEFT JOIN ranked r ON r.id = d.id
  LEFT JOIN skill_practice sp ON sp.skill_id = d.id AND sp.status IN ('open', 'in_progress')
  WHERE $1::bigint IS NULL OR d.id = $1
  ORDER BY r.rank NULLS LAST, d.companies_all DESC, d.name`;

const PRACTICE_ITEMS = `
  SELECT p.id, p.skill_id AS "skillId", k.name AS "skillName", p.kind, p.status,
         rs.level AS "resumeLevel", rs.evidence, p.created_at AS "createdAt", p.updated_at AS "updatedAt"
  FROM skill_practice p
  JOIN skills k ON k.id = p.skill_id
  LEFT JOIN resume_skills rs ON rs.skill_id = p.skill_id AND rs.resume_id = (SELECT id FROM current_resume)
  WHERE ($1::bigint IS NULL OR p.skill_id = $1) AND ($2::bigint IS NULL OR p.id = $2)
  ORDER BY (p.status IN ('open', 'in_progress')) DESC, p.status = 'in_progress' DESC, p.updated_at DESC`;

const IdParams = z.object({ id: z.coerce.number().int().positive() });
const StatusBody = z.object({ status: z.enum(SKILL_STATUSES as [string, ...string[]]) });
const NotesBody = z.object({ notes: z.string().max(20000).transform((s) => s.trim()) });
const PracticeStatusBody = z.object({ status: z.enum(PRACTICE_STATUSES as [string, ...string[]]) });
const NewPracticeBody = z.object({ skillId: z.number().int().positive(), kind: z.enum(['practice', 'improve']) });

async function skillRow(id: number): Promise<SkillRow> {
  const [row] = await query<SkillRow>(SKILL_ROWS, [id]);
  if (!row) throw new HttpError(404, 'skill not found');
  return row;
}

export async function skillRoutes(app: FastifyInstance) {
  app.get('/api/skills', async (): Promise<SkillRow[]> => query<SkillRow>(SKILL_ROWS, [null]));

  app.get('/api/skills/:id', async (req): Promise<SkillDetail> => {
    const { id } = IdParams.parse(req.params);
    const row = await skillRow(id);
    const [evidence, jobs, events, plans, practiceItems] = await Promise.all([
      query<{ evidence: string | null }>(
        'SELECT evidence FROM resume_skills WHERE skill_id = $1 AND resume_id = (SELECT id FROM current_resume)', [id]),
      query<SkillDetail['jobs'][number]>(`
        SELECT j.id, j.company, j.title, j.location, js.importance, s.relevant,
               coalesce(j.source_url, j.apply_url) AS url, j.posted_at AS "postedAt"
        FROM job_skills js JOIN jobs j ON j.id = js.job_id LEFT JOIN job_screening s ON s.job_id = j.id
        WHERE js.skill_id = $1
        ORDER BY s.relevant DESC NULLS LAST, js.importance = 'required' DESC, j.posted_at DESC NULLS LAST`, [id]),
      query<SkillDetail['events'][number]>(`
        SELECT from_status AS "fromStatus", to_status AS "toStatus", at, source
        FROM skill_events WHERE skill_id = $1 ORDER BY at DESC, id DESC`, [id]),
      query<SkillDetail['plans'][number]>(`
        SELECT w.id AS "planId", w.week_start::text AS "weekStart", ps.rank, ps.kind
        FROM weekly_plan_skills ps JOIN weekly_plans w ON w.id = ps.plan_id
        WHERE ps.skill_id = $1 ORDER BY w.week_start DESC`, [id]),
      query<PracticeItem>(PRACTICE_ITEMS, [id, null]),
    ]);
    return { ...row, resumeEvidence: evidence[0]?.evidence ?? null, jobs, events, plans, practiceItems };
  });

  // Status change from the website (recorded in skill_events with source 'website').
  app.put('/api/skills/:id/status', async (req): Promise<SkillRow> => {
    const { id } = IdParams.parse(req.params);
    const { status } = StatusBody.parse(req.body);
    const updated = await inTransaction('website', (c) => c.query('UPDATE skills SET status = $2 WHERE id = $1', [id, status]));
    if (!updated.rowCount) throw new HttpError(404, 'skill not found');
    return skillRow(id);
  });

  // Your own notes on a skill (empty text clears them).
  app.put('/api/skills/:id/notes', async (req): Promise<SkillRow> => {
    const { id } = IdParams.parse(req.params);
    const { notes } = NotesBody.parse(req.body);
    const updated = await query<{ id: number }>(
      'UPDATE skills SET notes = $2, notes_updated_at = now() WHERE id = $1 RETURNING id', [id, notes || null]);
    if (!updated.length) throw new HttpError(404, 'skill not found');
    return skillRow(id);
  });

  // Practice / improve items (skills already on the resume) + suggestions from the ranking.
  app.get('/api/practice', async (): Promise<PracticeResponse> => {
    const [items, suggestions] = await Promise.all([
      query<PracticeItem>(PRACTICE_ITEMS, [null, null]),
      query<PracticeSuggestion>(`
        SELECT p.id AS "skillId", p.name, p.kind, p.score, p.resume_level AS "resumeLevel",
               p.companies_all AS "companiesAll", p.ease_note AS "easeNote"
        FROM skill_priorities p
        WHERE p.kind IN ('improve', 'practice')
          AND NOT EXISTS (SELECT 1 FROM skill_practice sp WHERE sp.skill_id = p.id AND sp.status IN ('open', 'in_progress'))
        ORDER BY p.score DESC LIMIT 8`),
    ]);
    return { items, suggestions };
  });

  app.post('/api/practice', async (req, reply): Promise<PracticeItem> => {
    const { skillId, kind } = NewPracticeBody.parse(req.body);
    await skillRow(skillId);                                        // 404 if the skill does not exist
    const inserted = await query<{ id: number }>(`
      INSERT INTO skill_practice (skill_id, kind) VALUES ($1, $2)
      ON CONFLICT (skill_id) WHERE status IN ('open', 'in_progress') DO NOTHING RETURNING id`, [skillId, kind]);
    if (!inserted.length) throw new HttpError(409, 'this skill already has an open practice item');
    reply.code(201);
    return (await query<PracticeItem>(PRACTICE_ITEMS, [null, inserted[0].id]))[0];
  });

  app.put('/api/practice/:id', async (req): Promise<PracticeItem> => {
    const { id } = IdParams.parse(req.params);
    const { status } = PracticeStatusBody.parse(req.body);
    try {
      const res = await query<{ id: number }>('UPDATE skill_practice SET status = $2 WHERE id = $1 RETURNING id', [id, status]);
      if (!res.length) throw new HttpError(404, 'practice item not found');
    } catch (e) {
      // reopening an old item while another one for the same skill is active
      if ((e as { code?: string }).code === '23505') throw new HttpError(409, 'this skill already has an open practice item');
      throw e;
    }
    return (await query<PracticeItem>(PRACTICE_ITEMS, [null, id]))[0];
  });
}
