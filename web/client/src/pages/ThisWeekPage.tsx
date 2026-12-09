import { Link } from 'react-router';
import { relativeTime, workWeek } from '../api';
import { PlanView } from '../components/PlanView';
import { RunNowButton } from '../components/RunNowButton';
import { useCurrentPlan } from '../plans';
import { isRunning, REGENERATE_CONFIRM, useStatus } from '../run';

export function ThisWeekPage() {
  const { data, error, isLoading } = useCurrentPlan();
  const status = useStatus();
  const planTask = status.data?.tasks.find((t) => t.task === 'weekly_plan');
  if (isLoading) return <p className="muted">Loading this week's plan…</p>;
  if (error) return <div className="banner banner-error">Could not load the plan: {error.message}</div>;
  if (!data) return null;
  const running = isRunning(planTask);
  const failedAfter = planTask?.lastStatus === 'failed' && data.plan && planTask.lastRunAt && planTask.lastRunAt > data.plan.createdAt;

  return (
    <section>
      <div className="page-head">
        <h1>This week</h1>
        {planTask && (
          <RunNowButton t={planTask} label={data.isCurrent ? 'Regenerate plan' : 'Make the plan now'}
                        confirm={data.isCurrent ? REGENERATE_CONFIRM : undefined} />
        )}
      </div>
      {running && <div className="banner banner-ok">Making a new plan with Claude – about a minute. This page updates by itself.</div>}
      {failedAfter && !running && (
        <div className="banner banner-error">
          The last try to make a plan failed ({relativeTime(planTask!.lastRunAt)}): {planTask!.lastError?.slice(0, 200) ?? 'unknown error'}.
          The plan below is unchanged.
        </div>
      )}
      {!data.isCurrent && (
        <div className="banner banner-warn">
          The plan for the week of {workWeek(data.currentWeekStart)} is not ready yet. It is made on Friday 08:00, after
          Thursday's job intake and the AI processing finish (see <Link to="/status">Status</Link>).
          {data.plan && ' Showing the latest plan meanwhile.'}
        </div>
      )}
      {data.plan ? <PlanView plan={data.plan} /> : <p className="muted">No weekly plan yet. One is made every Friday at 08:00 from your resume and the collected jobs – or press “Make the plan now” above.</p>}
    </section>
  );
}
