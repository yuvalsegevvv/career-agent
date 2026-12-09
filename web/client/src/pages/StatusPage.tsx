import type { TaskStatus } from '../../../shared/types';
import { localDate, localTime, relativeTime } from '../api';
import { RunNowButton } from '../components/RunNowButton';
import { REGENERATE_CONFIRM, useStatus } from '../run';

export function StatusPage() {
  const { data, error, isLoading, dataUpdatedAt, refetch, isFetching } = useStatus();

  if (isLoading) return <p className="muted">Loading status…</p>;
  if (error) return <div className="banner banner-error">Could not load status: {String((error as Error).message)}</div>;
  if (!data) return null;
  const { tasks, usageLimit, counts, resume, plan } = data;

  return (
    <section>
      <div className="page-head">
        <h1>Status</h1>
        <button onClick={() => refetch()} disabled={isFetching}>{isFetching ? 'Refreshing…' : 'Refresh'}</button>
      </div>
      <p className="muted small">Updated {relativeTime(new Date(dataUpdatedAt).toISOString())} · refreshes every minute</p>

      {usageLimit.hit && (
        <div className="banner banner-warn">
          <strong>Claude usage limit reached</strong> (since {localTime(usageLimit.since)}). {usageLimit.waiting} AI item
          {usageLimit.waiting === 1 ? '' : 's'} waiting – nothing is lost; the next pipeline run (Sun–Thu 10:30 / 16:00) retries, or press “Run AI steps now” later.
        </div>
      )}

      <div className="cards">
        <Card label="Jobs collected" value={counts.jobs} />
        <Card label="Relevant jobs" value={counts.relevantJobs} />
        <Card label="Skills tracked" value={counts.skills} sub={`${counts.skillsLearning} learning`} />
        <Card label="AI items waiting" value={usageLimit.waiting} tone={usageLimit.waiting > 0 ? 'warn' : 'ok'} />
        <Card label="Weekly plan" value={plan.done ? 'Ready' : 'Pending'} tone={plan.done ? 'ok' : 'warn'}
              sub={`week of ${localDate(plan.weekStart)}`} />
        <Card label="Resume" value={resume ? resume.fileName.replace(/\.pdf$/i, '') : 'none'}
              sub={resume ? `processed ${relativeTime(resume.updatedAt)}` : 'put a PDF in files/'} small />
      </div>

      <h2>Workflows</h2>
      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>Task</th><th>Schedule</th><th>Last run</th><th>Result</th><th className="num">Items</th><th className="num">Waiting</th><th></th></tr>
          </thead>
          <tbody>{tasks.map((t) => <TaskRow key={t.task} t={t} />)}</tbody>
        </table>
      </div>
      <p className="muted small">
        Times are Israel time. AI tasks run through <code>claude -p</code> on the Pro subscription; a failed run saves nothing
        and the work is retried at the next pipeline run. Each step calls Claude only when it has waiting work.
        <strong> Run AI steps now</strong> runs the whole AI chain (no job scan); a step's <strong>Run now</strong> runs only that step.
        Buttons are unavailable while something runs, when nothing is waiting, or just before/after a scheduled run.
      </p>
    </section>
  );
}

function TaskRow({ t }: { t: TaskStatus }) {
  return (
    <>
      <tr>
        <td>{t.label}{t.usesAi && <span className="tag">AI</span>}</td>
        <td className="muted wrap small schedule">{t.schedule}</td>
        <td title={localTime(t.lastRunAt)}>{relativeTime(t.lastRunAt)}</td>
        <td><StatusPill t={t} /></td>
        <td className="num">{t.lastItems ?? '—'}</td>
        <td className={'num' + (t.pending ? ' warn-text' : '')}>{t.pending ?? '—'}</td>
        <td><RunNowButton t={t} {...(t.task === 'weekly_plan' ? { label: 'Regenerate', confirm: REGENERATE_CONFIRM } : t.task === 'pipeline' ? { label: 'Run AI steps now' } : {})} /></td>
      </tr>
      {t.lastError && (
        <tr className="error-row"><td colSpan={7}>Last error: {t.lastError.slice(0, 300)}</td></tr>
      )}
    </>
  );
}

function StatusPill({ t }: { t: TaskStatus }) {
  if (!t.lastStatus) return <span className="pill pill-muted">never ran</span>;
  if (t.limitHit) return <span className="pill pill-warn">usage limit</span>;
  if (t.lastStatus === 'failed') return <span className="pill pill-error">failed</span>;
  if (t.lastStatus === 'started') return <span className="pill pill-muted">running</span>;
  return <span className="pill pill-ok">ok</span>;
}

function Card({ label, value, sub, tone, small }: { label: string; value: string | number; sub?: string; tone?: 'ok' | 'warn'; small?: boolean }) {
  return (
    <div className={'card' + (tone ? ' card-' + tone : '')}>
      <div className="card-label">{label}</div>
      <div className={'card-value' + (small ? ' card-value-small' : '')}>{value}</div>
      {sub && <div className="card-sub">{sub}</div>}
    </div>
  );
}

