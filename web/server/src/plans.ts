import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type {
  CodingQuest, CurrentPlanResponse, PlanCheckItem, PlanDetail, PlanSkill, PlanSummary, Quest, ReadingItem, SkillKind, SkillStatus,
} from '../../shared/types.js';
import { query } from './db.js';

// ---------- raw DB shapes (sql/012: weekly_plans, weekly_plan_skills, plan_quests, plan_quest_skills, plan_items) ----------
export interface PlanRow { id: number; week_start: string; created_at: string; model: string | null }
export interface PlanSkillRow {
  skill_id: number; rank: number; kind: SkillKind; why: string | null; weekly_goal: string | null;
  name: string; status: SkillStatus; companies: number | null; ease: number | null; ai_relevance: number | null;
}
export interface QuestRow {
  id: number; kind: 'project' | 'coding'; title: string;
  summary: string | null; deliverable: string | null; ai_workflow_angle: string | null; estimated_hours: string | number | null;
  language: string | null; why_language: string | null; problem: string | null; function_signature: string | null;
  file_name: string | null; target_lines: number | null; estimated_minutes: number | null; integration: string | null;
  skill_ids: number[] | null;
}
export type ItemType = 'step' | 'criterion' | 'example' | 'constraint' | 'concept' | 'reading' | 'video';
export interface ItemRow {
  id: number; quest_id: number | null; item_type: ItemType; position: number; text: string; detail: string | null;
  url: string | null; skill_id: number | null; skill_name: string | null; minutes: number | null;
  url_ok: boolean | null; url_status: string | null; channel: string | null; video_id: string | null;
  views: string | number | null; published: string | null; done_at: string | Date | null;
}
const TICKABLE: ItemType[] = ['step', 'criterion', 'reading', 'video'];

/** Pure: DB rows → API shape. Items are expected in (position) order; each list is filtered from them. */
export function toPlanDetail(plan: PlanRow, skills: PlanSkillRow[], quests: QuestRow[], items: ItemRow[]): PlanDetail {
  const byPos = [...items].sort((a, b) => a.position - b.position);
  const of = (questId: number | null, ...types: ItemType[]) =>
    byPos.filter((i) => i.quest_id === questId && types.includes(i.item_type));
  const check = (i: ItemRow): PlanCheckItem => ({ id: Number(i.id), text: i.text, done: i.done_at != null });
  const num = (v: string | number | null) => (v == null ? null : Number(v));

  const topSkills: PlanSkill[] = [...skills].sort((a, b) => a.rank - b.rank).map((s) => ({
    skillId: Number(s.skill_id), name: s.name, why: s.why ?? '', weeklyGoal: s.weekly_goal ?? '',
    kind: s.kind, status: s.status, companies: s.companies, ease: s.ease, aiRelevance: s.ai_relevance,
  }));

  const p = quests.find((q) => q.kind === 'project');
  const quest: Quest | null = p ? {
    title: p.title, summary: p.summary ?? '', deliverable: p.deliverable ?? '', aiWorkflowAngle: p.ai_workflow_angle,
    estimatedHours: num(p.estimated_hours), skillIds: (p.skill_ids ?? []).map(Number),
    steps: of(p.id, 'step').map(check), criteria: of(p.id, 'criterion').map(check),
  } : null;

  const c = quests.find((q) => q.kind === 'coding');
  const codingQuest: CodingQuest | null = c ? {
    title: c.title, language: c.language ?? '', whyLanguage: c.why_language, problem: c.problem ?? '',
    functionSignature: c.function_signature ?? '', fileName: c.file_name ?? '', targetLines: c.target_lines,
    estimatedMinutes: c.estimated_minutes, integration: c.integration,
    examples: of(c.id, 'example').map((i) => ({ input: i.text, output: i.detail ?? '' })),
    constraints: of(c.id, 'constraint').map((i) => i.text),
    concepts: of(c.id, 'concept').map((i) => i.text),
    criteria: of(c.id, 'criterion').map(check),
  } : null;

  const reading: ReadingItem[] = of(null, 'reading', 'video').map((r) => ({
    id: Number(r.id), done: r.done_at != null, title: r.text, url: r.url ?? '',
    skillId: r.skill_id == null ? null : Number(r.skill_id), skillName: r.skill_name, why: r.detail ?? '',
    minutes: r.minutes ?? 0, urlOk: r.url_ok, urlStatus: r.url_status,
    type: r.item_type === 'video' ? 'video' : 'text',
    ...(r.item_type === 'video'
      ? { video: { channel: r.channel ?? '', videoId: r.video_id ?? '', views: num(r.views), published: r.published } } : {}),
  }));

  const tickable = items.filter((i) => TICKABLE.includes(i.item_type));
  return {
    id: Number(plan.id), weekStart: plan.week_start, createdAt: plan.created_at, model: plan.model,
    topSkills, quest, codingQuest, reading,
    completion: { done: tickable.filter((i) => i.done_at != null).length, total: tickable.length },
  };
}

// ---------- DB access ----------
const PLAN_COLS = 'id, week_start::text AS week_start, created_at, model';

async function loadPlanDetail(plan: PlanRow): Promise<PlanDetail> {
  const [skills, quests, items] = await Promise.all([
    query<PlanSkillRow>(`
      SELECT ps.skill_id, ps.rank, ps.kind, ps.why, ps.weekly_goal, k.name, k.status,
             d.companies_all AS companies, a.ease, k.ai_workflow_relevance AS ai_relevance
      FROM weekly_plan_skills ps
      JOIN skills k ON k.id = ps.skill_id
      LEFT JOIN skill_demand d ON d.id = k.id
      LEFT JOIN skill_assessment a ON a.skill_id = k.id
      WHERE ps.plan_id = $1`, [plan.id]),
    query<QuestRow>(`
      SELECT q.*, (SELECT array_agg(qs.skill_id ORDER BY qs.skill_id) FROM plan_quest_skills qs WHERE qs.quest_id = q.id) AS skill_ids
      FROM plan_quests q WHERE q.plan_id = $1`, [plan.id]),
    query<ItemRow>(`
      SELECT i.id, i.quest_id, i.item_type, i.position, i.text, i.detail, i.url, i.skill_id, k.name AS skill_name, i.minutes,
             i.url_ok, i.url_status, i.channel, i.video_id, i.views, i.published::text AS published, i.done_at
      FROM plan_items i LEFT JOIN skills k ON k.id = i.skill_id
      WHERE i.plan_id = $1 ORDER BY i.position`, [plan.id]),
  ]);
  return toPlanDetail(plan, skills, quests, items);
}

export class HttpError extends Error {
  constructor(public statusCode: number, message: string) { super(message); }
}

const IdParams = z.object({ id: z.coerce.number().int().positive() });
const ItemParams = z.object({ id: z.coerce.number().int().positive(), itemId: z.coerce.number().int().positive() });
const TickBody = z.object({ done: z.boolean() });

async function planById(id: number): Promise<PlanRow> {
  const [plan] = await query<PlanRow>(`SELECT ${PLAN_COLS} FROM weekly_plans WHERE id = $1`, [id]);
  if (!plan) throw new HttpError(404, 'plan not found');
  return plan;
}

export async function planRoutes(app: FastifyInstance) {
  // This week's plan; while it is still pending, the latest older plan (isCurrent = false).
  app.get('/api/plans/current', async (): Promise<CurrentPlanResponse> => {
    const [slot] = await query<{ week_start: string }>('SELECT week_start::text AS week_start FROM weekly_plan_slot');
    const [plan] = await query<PlanRow>(
      `SELECT ${PLAN_COLS} FROM weekly_plans WHERE week_start <= $1::date ORDER BY week_start DESC LIMIT 1`, [slot.week_start]);
    return {
      currentWeekStart: slot.week_start,
      plan: plan ? await loadPlanDetail(plan) : null,
      isCurrent: plan?.week_start === slot.week_start,
    };
  });

  app.get('/api/plans', async (): Promise<PlanSummary[]> => query<PlanSummary>(`
    SELECT w.id, w.week_start::text AS "weekStart", w.created_at AS "createdAt", coalesce(q.title, '') AS "questTitle",
           (SELECT coalesce(array_agg(k.name ORDER BY ps.rank), '{}') FROM weekly_plan_skills ps JOIN skills k ON k.id = ps.skill_id
            WHERE ps.plan_id = w.id) AS skills,
           c.done, c.total
    FROM weekly_plans w
    JOIN plan_completion c ON c.plan_id = w.id
    LEFT JOIN plan_quests q ON q.plan_id = w.id AND q.kind = 'project'
    ORDER BY w.week_start DESC`));

  app.get('/api/plans/:id', async (req): Promise<PlanDetail> => {
    const { id } = IdParams.parse(req.params);
    return loadPlanDetail(await planById(id));
  });

  // Tick / untick one item of a plan (quest step, acceptance criterion, coding-quest criterion, reading or video).
  app.put('/api/plans/:id/items/:itemId', async (req): Promise<PlanDetail> => {
    const { id, itemId } = ItemParams.parse(req.params);
    const { done } = TickBody.parse(req.body);
    const plan = await planById(id);
    const updated = await query<{ id: number }>(`
      UPDATE plan_items SET done_at = CASE WHEN $3 THEN coalesce(done_at, now()) END
      WHERE id = $2 AND plan_id = $1 AND item_type = ANY($4::text[])
      RETURNING id`, [id, itemId, done, TICKABLE]);
    if (!updated.length) throw new HttpError(404, `no tickable item #${itemId} in this plan`);
    return loadPlanDetail(plan);
  });
}
