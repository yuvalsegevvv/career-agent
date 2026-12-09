import type { PracticeItem, PracticeStatus } from '../../../shared/types';
import { useSetPracticeStatus } from '../skills';

/** Buttons that move a practice item along: open → in progress → done, or dismiss / reopen. */
export function PracticeActions({ item }: { item: PracticeItem }) {
  const set = useSetPracticeStatus();
  const go = (status: PracticeStatus) => set.mutate({ id: item.id, status });
  const busy = set.isPending;
  return (
    <span className="actions">
      {item.status === 'open' && <button disabled={busy} onClick={() => go('in_progress')}>Start</button>}
      {(item.status === 'open' || item.status === 'in_progress') && (
        <>
          <button disabled={busy} onClick={() => go('done')}>Done</button>
          <button disabled={busy} className="quiet" onClick={() => go('dismissed')}>Dismiss</button>
        </>
      )}
      {(item.status === 'done' || item.status === 'dismissed') && <button disabled={busy} className="quiet" onClick={() => go('open')}>Reopen</button>}
      {set.isError && <span className="error-text small"> {set.error.message}</span>}
    </span>
  );
}
