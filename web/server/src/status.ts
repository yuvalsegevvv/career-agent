import type { RunStatus, StatusResponse, TaskStatus } from '../../shared/types.js';
import { query } from './db.js';
import { busyFor, pipelineRunning, runBlockedReason, triggeredAt } from './run.js';
import type { RunnableTask } from '../../shared/types.js';

// The n8n workflows in the order the Career pipeline runs them. Keep in sync with CLAUDE.md ("Schedule").
// runTask = what "Run now" starts for this row (the pipeline row starts the AI steps only, never the job scan).
export const TASKS: { task: string; label: string; schedule: string; usesAi: boolean; runTask: RunnableTask | null }[] = [
  { task: 'pipeline', label: 'Career pipeline', schedule: 'Sun–Thu 10:30 & 16:00: scan, then every AI step (a missed slot runs once when the PC is back)', usesAi: false, runTask: 'ai_chain' },
  { task: 'job_intake', label: 'Job intake (scan)', schedule: 'first step of the pipeline', usesAi: false, runTask: null },
  { task: 'alert_email', label: 'Job alert emails', schedule: 'when an alert email reaches the alert mailbox (LinkedIn / Indeed / Drushim / AllJobs; set ALERT_IMAP_* in .env)', usesAi: false, runTask: null },
  { task: 'resume_skills', label: 'Resume skills', schedule: 'pipeline + resume upload (changed file only)', usesAi: true, runTask: 'resume_skills' },
  { task: 'alert_jobs', label: 'Jobs from alert emails', schedule: 'pipeline, before screening (only when alert emails wait)', usesAi: true, runTask: 'alert_jobs' },
  { task: 'job_screening', label: 'Job screening', schedule: 'pipeline + after you add a job', usesAi: true, runTask: 'job_screening' },
  { task: 'job_skills', label: 'Job skill extraction', schedule: 'pipeline, after screening', usesAi: true, runTask: 'job_skills' },
  { task: 'skill_ease', label: 'Skill ease rating', schedule: 'pipeline, after new skills or a new resume', usesAi: true, runTask: 'skill_ease' },
  { task: 'weekly_plan', label: 'Weekly plan', schedule: 'Fri 08:00 (missed → as soon as the PC is back)', usesAi: true, runTask: 'weekly_plan' },
  { task: 'hot_job_alert', label: 'Hot job alert', schedule: 'pipeline, after job skills: Discord ping for a relevant job matching ≥ 50% of your skills', usesAi: false, runTask: null },
  { task: 'discord_notice', label: 'Discord notices', schedule: 'new weekly plan (right after it is made) + a task that failed 3 times in a row (checked every 10 min)', usesAi: false, runTask: null },
  { task: 'backup', label: 'Database backup', schedule: 'daily (checked hourly; a missed day runs when the PC is back), keeps 14 in ./backups', usesAi: false, runTask: null },
  { task: 'discord_reminder', label: 'Discord reminder', schedule: 'Mon & Wed 10:00 if items are open (Mon: only if ≤ half done)', usesAi: false, runTask: null },
];

export interface RunRow {
  task: string;
  last_status: RunStatus | null;
  last_run_at: string | null;
  last_success_at: string | null;
  last_failure_at: string | null;
  last_error: string | null;
  last_items: number | null;
  last_limit_hit: boolean | null;
}
export interface BacklogRow { task: string; pending: number }

/** Pure part: merges run history + backlog into one row per task and works out the usage-limit banner. */
export function buildTasks(runs: RunRow[], backlog: BacklogRow[]): { tasks: TaskStatus[]; usageLimit: StatusResponse['usageLimit'] } {
  const runBy = new Map(runs.map((r) => [r.task, r]));
  const pendingBy = new Map(backlog.map((b) => [b.task, b.pending]));
  const tasks: TaskStatus[] = TASKS.map((t) => {
    const r = runBy.get(t.task);
    return {
      ...t,
      pending: pendingBy.get(t.task) ?? null,
      lastStatus: r?.last_status ?? null,
      lastRunAt: r?.last_run_at ?? null,
      lastSuccessAt: r?.last_success_at ?? null,
      lastFailureAt: r?.last_failure_at ?? null,
      lastError: r?.last_status === 'failed' ? r.last_error : null,
      lastItems: r?.last_items ?? null,
      limitHit: r?.last_status === 'failed' && r.last_limit_hit === true,
      triggeredAt: null,
      runNow: null,
    };
  });
  const limited = tasks.filter((t) => t.limitHit);
  const since = limited.map((t) => t.lastFailureAt).filter((x): x is string => !!x).sort()[0] ?? null;
  const waiting = tasks.filter((t) => t.usesAi).reduce((n, t) => n + (t.pending ?? 0), 0);
  return { tasks, usageLimit: { hit: limited.length > 0, since, waiting } };
}

export async function getStatus(): Promise<StatusResponse> {
  const [runs, backlog, counts, resume, plan] = await Promise.all([
    query<RunRow>(`
      SELECT task,
             (array_agg(status ORDER BY started_at DESC, id DESC))[1]                        AS last_status,
             max(started_at)                                                                 AS last_run_at,
             max(started_at) FILTER (WHERE status = 'success')                               AS last_success_at,
             max(started_at) FILTER (WHERE status = 'failed')                                AS last_failure_at,
             (array_agg(error ORDER BY started_at DESC, id DESC))[1]                         AS last_error,
             (array_agg(items ORDER BY started_at DESC, id DESC))[1]                         AS last_items,
             (array_agg(coalesce((details->>'limit_hit')::boolean, false) ORDER BY started_at DESC, id DESC))[1] AS last_limit_hit
      FROM automation_runs GROUP BY task`),
    query<BacklogRow>(`SELECT task, pending::int AS pending FROM ai_backlog`),
    query<StatusResponse['counts']>(`
      SELECT (SELECT count(*) FROM jobs)::int                                   AS "jobs",
             (SELECT count(*) FROM relevant_jobs)::int                          AS "relevantJobs",
             (SELECT count(*) FROM skills)::int                                 AS "skills",
             (SELECT count(*) FROM skills WHERE status = 'learning')::int       AS "skillsLearning"`),
    query<{ fileName: string; updatedAt: string }>(`SELECT file_name AS "fileName", updated_at AS "updatedAt" FROM current_resume`),
    query<StatusResponse['plan']>(`
      SELECT s.week_start::text AS "weekStart", s.done,
             NOT s.done AS due,
             (SELECT max(week_start)::text FROM weekly_plans) AS "latestWeekStart"
      FROM weekly_plan_slot s`),
  ]);
  const now = new Date();
  const built = buildTasks(runs, backlog);
  const pipeline = await pipelineRunning();
  for (const t of built.tasks) {
    if (!t.runTask) continue;
    // pipeline row: started here, or a scheduled run in progress ("started" logged < 30 min ago, not finished)
    t.triggeredAt = triggeredAt(t.runTask) ?? (t.task === 'pipeline' && pipeline ? t.lastRunAt : null);
    const reason = runBlockedReason(t.runTask, now, t.pending, busyFor(t.runTask, pipeline));
    t.runNow = { allowed: !reason, reason };
  }
  return { now: now.toISOString(), ...built, counts: counts[0], resume: resume[0] ?? null, plan: plan[0] };
}
