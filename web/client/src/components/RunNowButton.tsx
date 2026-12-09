import type { RunnableTask, TaskStatus } from '../../../shared/types';
import { isRunning, useRunNow } from '../run';

/** "Run now" for one AI workflow. Disabled (with the reason as a tooltip) when the server would refuse. */
export function RunNowButton({ t, label = 'Run now', confirm }: { t: TaskStatus; label?: string; confirm?: string }) {
  const run = useRunNow();
  if (!t.runNow || !t.runTask) return null;
  if (isRunning(t)) {
    return <span className="pill pill-muted" title="Started from the website – this page updates when it finishes">running…</span>;
  }
  const click = () => {
    if (confirm && !window.confirm(confirm)) return;
    run.mutate(t.runTask as RunnableTask);
  };
  return (
    <span className="run-now">
      <button className="small-button" onClick={click} disabled={!t.runNow.allowed || run.isPending}
              title={t.runNow.reason ? `Can't start now: ${t.runNow.reason}` : 'Start this now instead of waiting for the next scheduled run'}>
        {run.isPending ? 'Starting…' : label}
      </button>
      {run.isError && <span className="error-text small"> {run.error.message}</span>}
    </span>
  );
}
