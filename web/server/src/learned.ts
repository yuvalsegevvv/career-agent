import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { LearnedItem } from '../../shared/types.js';
import { query } from './db.js';

/** Everything marked done (sql/007 learning_log). The weekly plan never suggests these materials again. */
export const LEARNED_SQL = `
  SELECT l.id, l.kind, l.title, l.url, l.skill_id AS "skillId", k.name AS "skillName",
         l.plan_id AS "planId", w.week_start::text AS "weekStart", l.done_at AS "doneAt"
  FROM learning_log l
  LEFT JOIN skills k ON k.id = l.skill_id
  LEFT JOIN weekly_plans w ON w.id = l.plan_id`;

export async function learnedRoutes(app: FastifyInstance) {
  app.get('/api/learned', async (req): Promise<LearnedItem[]> => {
    const { skillId } = z.object({ skillId: z.coerce.number().int().positive().optional() }).parse(req.query);
    return skillId
      ? query<LearnedItem>(`${LEARNED_SQL} WHERE l.skill_id = $1 ORDER BY l.done_at DESC`, [skillId])
      : query<LearnedItem>(`${LEARNED_SQL} ORDER BY l.done_at DESC`);
  });
}
