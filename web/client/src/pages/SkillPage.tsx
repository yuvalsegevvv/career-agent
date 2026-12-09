import { Link, useParams } from 'react-router';
import type { SkillDetail } from '../../../shared/types';
import { localDate, localTime, relativeTime, workWeek } from '../api';
import { StatusSelect } from '../components/StatusSelect';
import { PracticeActions } from '../components/PracticeActions';
import { CATEGORY_LABEL, KIND_HELP, KIND_LABEL, LEVEL_LABEL, PRACTICE_LABEL, STATUS_LABEL } from '../labels';
import { practiceKindFor, useAddPractice, useSkill } from '../skills';
import { LearnedList } from '../components/LearnedList';
import { NotesEditor } from '../components/NotesEditor';
import { useLearned } from '../learned';

export function SkillPage() {
  const id = Number(useParams().id);
  const { data: s, error, isLoading } = useSkill(id);

  return (
    <section>
      <p className="small"><Link to="/skills">← Skills</Link></p>
      {isLoading && <p className="muted">Loading…</p>}
      {error && <div className="banner banner-error">Could not load the skill: {error.message}</div>}
      {s && <SkillBody s={s} />}
    </section>
  );
}

function SkillBody({ s }: { s: SkillDetail }) {
  const add = useAddPractice();
  const activePractice = s.practiceItems.find((p) => p.status === 'open' || p.status === 'in_progress');
  return (
    <>
      <div className="page-head">
        <div>
          <h1>{s.name}</h1>
          <div className="tags">
            {s.category && <span className="tag">{CATEGORY_LABEL[s.category] ?? s.category}</span>}
            {s.kind && <span className="tag" title={KIND_HELP[s.kind]}>{KIND_LABEL[s.kind]}</span>}
            {s.recentlyPlanned && <span className="tag">recent plan</span>}
          </div>
        </div>
        <label className="status-field">Status <StatusSelect id={s.id} status={s.status} /></label>
      </div>
      <p className="muted small">Status since {localTime(s.statusUpdatedAt)}.</p>

      <div className="cards">
        <Card label="Rank" value={s.rank ? `#${s.rank}` : '—'} sub={s.score != null ? `score ${s.score.toFixed(2)}` : 'not ranked'} />
        <Card label="Companies asking" value={s.companiesAll} sub={`${s.companiesRelevant} with junior-relevant jobs`} />
        <Card label="Jobs" value={s.jobsAll} sub={`${s.jobsRequired} list it as required`} />
        <Card label="Ease for you" value={s.ease != null ? `${s.ease}/5` : '—'} sub={s.easeNote ?? undefined} />
        <Card label="AI-workflow relevance" value={s.aiRelevance != null ? `${s.aiRelevance}/3` : '—'} />
        <Card label="On your resume" value={s.resumeLevel ? LEVEL_LABEL[s.resumeLevel] : 'no'} sub={s.resumeEvidence ?? undefined} />
      </div>

      <h2>Notes</h2>
      <NotesEditor id={s.id} notes={s.notes} updatedAt={s.notesUpdatedAt} />

      {s.resumeLevel && (
        <>
          <h2>Practice</h2>
          {activePractice ? (
            <div className="practice-inline">
              <span>{activePractice.kind} item · <strong>{PRACTICE_LABEL[activePractice.status]}</strong></span>
              <PracticeActions item={activePractice} />
            </div>
          ) : (
            <p>
              <button disabled={add.isPending} onClick={() => add.mutate({ skillId: s.id, kind: practiceKindFor(s.resumeLevel) })}>
                Add as {practiceKindFor(s.resumeLevel)} item
              </button>
              {add.isError && <span className="error-text small"> {add.error.message}</span>}
            </p>
          )}
        </>
      )}

      <LearnedForSkill id={s.id} />

      {s.plans.length > 0 && (
        <>
          <h2>In weekly plans</h2>
          <ul className="plain">
            {s.plans.map((p) => (
              <li key={p.planId}><Link to={`/history/${p.planId}`}>Week of {workWeek(p.weekStart)}</Link> <span className="muted small">· #{p.rank} · {p.kind}</span></li>
            ))}
          </ul>
        </>
      )}

      <h2>Jobs asking for it <span className="muted small">{s.jobs.length}</span></h2>
      {s.jobs.length ? (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Company</th><th>Title</th><th>Location</th><th>Importance</th><th>Relevant</th><th>Posted</th></tr></thead>
            <tbody>
              {s.jobs.map((j) => (
                <tr key={j.id}>
                  <td>{j.company}</td>
                  <td className="wrap"><div className="clamp" title={j.title}>{j.url ? <a href={j.url} target="_blank" rel="noopener noreferrer">{j.title}</a> : j.title}</div></td>
                  <td className="muted wrap"><div className="clamp" title={j.location ?? ''}>{j.location ?? ''}</div></td>
                  <td>{j.importance === 'required' ? 'required' : <span className="muted">nice to have</span>}</td>
                  <td>{j.relevant ? <span className="pill pill-ok">junior fit</span> : <span className="muted">—</span>}</td>
                  <td className="muted">{j.postedAt ? localDate(j.postedAt.slice(0, 10)) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="muted">No collected job mentions it (it comes from your resume).</p>}

      <h2>Status history</h2>
      <ul className="plain timeline">
        {s.events.map((e, i) => (
          <li key={i}>
            <span title={localTime(e.at)}>{relativeTime(e.at)}</span>{' · '}
            {e.fromStatus ? <>{STATUS_LABEL[e.fromStatus]} → </> : 'added as '}<strong>{STATUS_LABEL[e.toStatus]}</strong>
            {e.source && <span className="muted small"> ({e.source === 'website' ? 'you, on the website' : e.source})</span>}
          </li>
        ))}
      </ul>
    </>
  );
}

function Card({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="card">
      <div className="card-label">{label}</div>
      <div className="card-value">{value}</div>
      {sub && <div className="card-sub">{sub}</div>}
    </div>
  );
}

function LearnedForSkill({ id }: { id: number }) {
  const { data } = useLearned(id);
  if (!data?.length) return null;
  return (
    <>
      <h2>Learned <span className="muted small">{data.length}</span></h2>
      <LearnedList items={data} showSkill={false} />
    </>
  );
}
