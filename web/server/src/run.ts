import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { RUNNABLE_TASKS, type RunResult, type RunnableTask } from '../../shared/types.js';
import { query } from './db.js';
import { HttpError } from './plans.js';

const N8N = process.env.N8N_WEBHOOK_BASE ?? 'http://localhost:5678/webhook';

/** Tasks that only make sense with waiting work (others always run: resume check, plan = regenerate, AI steps). */
const NEEDS_BACKLOG: RunnableTask[] = ['alert_jobs', 'job_screening', 'job_skills', 'skill_ease'];

// "Run now" presses that have not finished yet. The n8n webhook answers only when the workflow ends, so the open
// request = the run is going. In memory: a restart of the API only forgets the "running…" hint.
const running = new Map<RunnableTask, string>();
export const triggeredAt = (task: string) => running.get(task as RunnableTask) ?? null;
const MAX_WAIT_MS = 15 * 60_000;

/** Israel-time weekday (0 = Sunday) and minute of the day. */
export function israelClock(d: Date): { dow: number; min: number } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Jerusalem', weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
  }).formatToParts(d).map((p) => [p.type, p.value]));
  return { dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday), min: Number(parts.hour) * 60 + Number(parts.minute) };
}

/** Scheduled starts (keep in sync with n8n): the Career pipeline Sun–Thu 10:30 & 16:00, the weekly plan Fri 08:00. */
export function scheduledSoon(task: RunnableTask, clock: { dow: number; min: number }): string | null {
  const near = (at: number) => clock.min >= at - 2 && clock.min <= at + 15;
  if (clock.dow <= 4 && near(10 * 60 + 30)) return 'the scheduled pipeline runs at 10:30 – try again after 10:45';
  if (clock.dow <= 4 && near(16 * 60)) return 'the scheduled pipeline runs at 16:00 – try again after 16:15';
  if (clock.dow === 5 && (task === 'weekly_plan' || task === 'ai_chain') && clock.min >= 478 && clock.min <= 485) {
    return 'the weekly plan is made at 08:00 – try again after 08:05';
  }
  return null;
}

export interface Busy { self: boolean; chain: boolean; other: boolean; pipeline: boolean }

/**
 * Pure: may the user start this task now? Returns the reason it may not, or null.
 * Guards against two runs on the same backlog (double click, or the scheduled pipeline running at the same time).
 */
export function runBlockedReason(task: RunnableTask, now: Date, pending: number | null, busy: Busy): string | null {
  if (NEEDS_BACKLOG.includes(task) && !pending) return 'nothing is waiting';
  if (busy.self) return 'already running – wait for it to finish';
  if (busy.pipeline || busy.chain) return 'the AI steps are running – wait for them to finish';
  if (task === 'ai_chain' && busy.other) return 'another AI step is running – wait for it to finish';
  return scheduledSoon(task, israelClock(now));
}

/**
 * Calls the workflow's "run now" webhook (POST /webhook/career/run/<task>). n8n answers when the workflow has finished,
 * so this waits only a few seconds for an early error (n8n down, webhook not registered) and then lets it run;
 * the task counts as running until the call returns. Success or failure itself is logged by the workflow in automation_runs.
 */
export async function triggerTask(task: RunnableTask): Promise<RunResult> {
  const at = new Date().toISOString();
  const call = fetch(`${N8N}/career/run/${task.replace(/_/g, '-')}`, { method: 'POST', signal: AbortSignal.timeout(MAX_WAIT_MS) })
    .then(async (res) => { await res.body?.cancel(); return res.status; });
  running.set(task, at);
  const done = () => { if (running.get(task) === at) running.delete(task); };
  call.then(done, done);
  const early = await Promise.race([
    call.then((status) => (status === 404 ? 'webhook not found (is the workflow active?)' : null), (e: Error) => 'could not reach n8n: ' + e.message),
    new Promise<null>((r) => setTimeout(() => r(null), 3_000)),
  ]);
  if (early) { done(); throw new HttpError(502, early); }
  return { task, triggeredAt: at };
}

/** The Career pipeline (scheduled, or AI steps started from here) logs "started" and, at the end, "success". */
const PIPELINE_RUNNING_SQL = `
  SELECT coalesce(max(started_at) FILTER (WHERE status = 'started')
                    > coalesce(max(started_at) FILTER (WHERE status <> 'started'), '-infinity')
                  AND max(started_at) FILTER (WHERE status = 'started') > now() - interval '30 minutes', false) AS running
  FROM automation_runs WHERE task = 'pipeline'`;

export async function pipelineRunning(): Promise<boolean> {
  const [r] = await query<{ running: boolean }>(PIPELINE_RUNNING_SQL);
  return r.running;
}

export function busyFor(task: RunnableTask, pipeline: boolean): Busy {
  return {
    self: running.has(task),
    chain: task !== 'ai_chain' && running.has('ai_chain'),
    other: [...running.keys()].some((t) => t !== task),
    pipeline,
  };
}

export async function checkRun(task: RunnableTask, now = new Date()): Promise<string | null> {
  const [[row], pipeline] = await Promise.all([
    query<{ pending: number | null }>(`SELECT (SELECT pending::int FROM ai_backlog WHERE task = $1) AS pending`, [task]),
    pipelineRunning(),
  ]);
  return runBlockedReason(task, now, row.pending, busyFor(task, pipeline));
}

/** Starts the AI steps (no job scan) if allowed; used after "Add a job" and a resume upload. Never throws. */
export async function startAiChain(): Promise<{ started: boolean; reason: string | null }> {
  const reason = await checkRun('ai_chain').catch(() => 'could not check');
  if (reason) return { started: false, reason };
  return triggerTask('ai_chain').then(() => ({ started: true, reason: null }), (e: Error) => ({ started: false, reason: e.message }));
}

export async function runRoutes(app: FastifyInstance) {
  app.post('/api/run/:task', async (req): Promise<RunResult> => {
    const { task } = z.object({ task: z.enum(RUNNABLE_TASKS as [RunnableTask, ...RunnableTask[]]) }).parse(req.params);
    const blocked = await checkRun(task);
    if (blocked) throw new HttpError(409, `Can't start now: ${blocked}.`);
    return triggerTask(task);
  });
}
