import { Link } from 'react-router';
import type { PracticeItem } from '../../../shared/types';
import { relativeTime } from '../api';
import { PracticeActions } from '../components/PracticeActions';
import { LEVEL_LABEL, PRACTICE_LABEL } from '../labels';
import { useAddPractice, usePractice } from '../skills';

export function PracticePage() {
  const { data, error, isLoading } = usePractice();
  const add = useAddPractice();
  if (isLoading) return <p className="muted">Loading practice items…</p>;
  if (error) return <div className="banner banner-error">Could not load practice items: {error.message}</div>;
  if (!data) return null;
  const active = data.items.filter((i) => i.status === 'open' || i.status === 'in_progress');
  const finished = data.items.filter((i) => i.status === 'done' || i.status === 'dismissed');

  return (
    <section>
      <h1>Practice</h1>
      <p className="muted small">
        Skills already on your resume that jobs ask for: <strong>improve</strong> = listed at a basic level,
        <strong> practice</strong> = working level. Tracked here, apart from the new-skill statuses. A weekly plan that picks one
        adds it automatically; done or dismissed items stay out of the ranking for 60 days.
      </p>

      <h2>Active <span className="muted small">{active.length}</span></h2>
      {active.length ? (
        <div className="practice-list">{active.map((i) => <PracticeCard key={i.id} item={i} />)}</div>
      ) : <p className="muted">No active items. Add one from the suggestions below.</p>}

      <h2>Suggested <span className="muted small">top of the ranking</span></h2>
      {data.suggestions.length ? (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Skill</th><th>Kind</th><th>On resume</th><th className="num">Companies</th><th className="num">Score</th><th>Why it's easy</th><th></th></tr></thead>
            <tbody>
              {data.suggestions.map((s) => (
                <tr key={s.skillId}>
                  <td><Link to={`/skills/${s.skillId}`}>{s.name}</Link></td>
                  <td>{s.kind}</td>
                  <td className="muted">{s.resumeLevel ? LEVEL_LABEL[s.resumeLevel] : '—'}</td>
                  <td className="num">{s.companiesAll}</td>
                  <td className="num">{s.score.toFixed(2)}</td>
                  <td className="muted wrap small">{s.easeNote ?? ''}</td>
                  <td>
                    <button disabled={add.isPending} onClick={() => add.mutate({ skillId: s.skillId, kind: s.kind })}>Add</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="muted">No suggestions right now.</p>}
      {add.isError && <div className="banner banner-error">Could not add: {add.error.message}</div>}

      {finished.length > 0 && (
        <details className="finished">
          <summary>Finished <span className="muted small">{finished.length}</span></summary>
          <div className="practice-list">{finished.map((i) => <PracticeCard key={i.id} item={i} />)}</div>
        </details>
      )}
    </section>
  );
}

function PracticeCard({ item }: { item: PracticeItem }) {
  return (
    <article className={'practice-card practice-' + item.status}>
      <div>
        <Link to={`/skills/${item.skillId}`}><strong>{item.skillName}</strong></Link>
        <span className="tag">{item.kind}</span>
        <span className="tag">{PRACTICE_LABEL[item.status]}</span>
        <div className="muted small">
          {item.resumeLevel ? `${LEVEL_LABEL[item.resumeLevel]} on resume` : ''}{item.evidence ? ` · ${item.evidence}` : ''}
        </div>
        <div className="muted small">added {relativeTime(item.createdAt)} · updated {relativeTime(item.updatedAt)}</div>
      </div>
      <PracticeActions item={item} />
    </article>
  );
}
