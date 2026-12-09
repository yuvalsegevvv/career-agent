import { describe, expect, it } from 'vitest';
import { buildTasks, TASKS, type RunRow } from './status.js';

const run = (task: string, over: Partial<RunRow> = {}): RunRow => ({
  task, last_status: 'success', last_run_at: '2026-12-05T09:00:00.000Z', last_success_at: '2026-12-05T09:00:00.000Z',
  last_failure_at: null, last_error: null, last_items: 3, last_limit_hit: false, ...over,
});

describe('buildTasks', () => {
  it('returns every known task, even without runs', () => {
    const { tasks, usageLimit } = buildTasks([], []);
    expect(tasks.map((t) => t.task)).toEqual(TASKS.map((t) => t.task));
    expect(tasks.every((t) => t.lastStatus === null)).toBe(true);
    expect(usageLimit).toEqual({ hit: false, since: null, waiting: 0 });
  });

  it('flags the usage limit only when the LATEST run failed with limit_hit', () => {
    const runs = [
      run('job_screening', { last_status: 'failed', last_limit_hit: true, last_failure_at: '2026-12-05T10:10:00.000Z', last_error: 'usage limit' }),
      run('job_skills', { last_status: 'success', last_limit_hit: false, last_failure_at: '2026-12-04T10:30:00.000Z' }),
    ];
    const { tasks, usageLimit } = buildTasks(runs, [{ task: 'job_screening', pending: 13 }, { task: 'job_skills', pending: 2 }]);
    expect(tasks.find((t) => t.task === 'job_screening')?.limitHit).toBe(true);
    expect(tasks.find((t) => t.task === 'job_skills')?.limitHit).toBe(false);
    expect(usageLimit).toEqual({ hit: true, since: '2026-12-05T10:10:00.000Z', waiting: 15 });
  });

  it('hides the error of an older failure once the task succeeded again', () => {
    const { tasks } = buildTasks([run('skill_ease', { last_error: 'old error', last_failure_at: '2026-12-01T00:00:00.000Z' })], []);
    expect(tasks.find((t) => t.task === 'skill_ease')?.lastError).toBeNull();
  });
});
