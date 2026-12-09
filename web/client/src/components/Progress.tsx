export function Progress({ done, total, compact }: { done: number; total: number; compact?: boolean }) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <div className={'progress' + (compact ? ' progress-compact' : '')} title={`${done} of ${total} done`}>
      <div className="progress-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className="progress-fill" style={{ width: pct + '%' }} />
      </div>
      <span className="progress-label">{compact ? `${pct}%` : `${done} / ${total} done (${pct}%)`}</span>
    </div>
  );
}
