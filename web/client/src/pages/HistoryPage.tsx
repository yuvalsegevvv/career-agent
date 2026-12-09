import { Link, useNavigate } from 'react-router';
import { workWeek } from '../api';
import { Progress } from '../components/Progress';
import { usePlanList } from '../plans';
import { LearnedList } from '../components/LearnedList';
import { learnedCounts, useLearned } from '../learned';
import type { LearnedKind } from '../../../shared/types';

const NOUN: Record<LearnedKind, [string, string]> = {
  reading: ['reading', 'readings'], video: ['video', 'videos'], quest: ['quest', 'quests'], coding: ['coding quest', 'coding quests'], practice: ['practice item', 'practice items'],
};

export function HistoryPage() {
  const { data, error, isLoading } = usePlanList();
  const navigate = useNavigate();
  const learned = useLearned();
  if (isLoading) return <p className="muted">Loading plans…</p>;
  if (error) return <div className="banner banner-error">Could not load plans: {error.message}</div>;

  return (
    <section>
      <h1>History</h1>
      <p className="muted">All weekly plans and how much of each you completed.</p>
      {!data?.length ? <p className="muted">No plans yet.</p> : (
        <div className="table-wrap">
          <table className="clickable">
            <thead><tr><th>Week</th><th>Skills</th><th>Quest</th><th>Progress</th></tr></thead>
            <tbody>
              {data.map((p) => (
                <tr key={p.id} onClick={() => navigate(`/history/${p.id}`)}>
                  <td><Link to={`/history/${p.id}`} onClick={(e) => e.stopPropagation()}>{workWeek(p.weekStart)}</Link></td>
                  <td>{p.skills.join(', ')}</td>
                  <td className="wrap">{p.questTitle}</td>
                  <td><Progress done={p.done} total={p.total} compact /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h2>Learned <span className="muted small">only what you marked done</span></h2>
      {learned.error && <div className="banner banner-error">Could not load the learned list: {learned.error.message}</div>}
      {learned.data && (learned.data.length ? (
        <>
          <p className="muted small">
            {Object.entries(learnedCounts(learned.data)).filter(([, n]) => n).map(([k, n]) => `${n} ${NOUN[k as LearnedKind][n === 1 ? 0 : 1]}`).join(' · ')}
            {' '}– the weekly plan won't suggest these again or repeat their topics.
          </p>
          <LearnedList items={learned.data} />
        </>
      ) : <p className="muted">Nothing yet. Tick readings and videos, finish a quest (all steps or all criteria) or mark practice done, and it shows up here.</p>)}
    </section>
  );
}
