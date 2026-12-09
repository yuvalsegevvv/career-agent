import { useMemo } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { localDate } from '../api';
import { filterJobs, JOB_VIEWS, useJobs, viewCounts, type JobView } from '../jobs';

export function JobsPage() {
  const { data, error, isLoading } = useJobs();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const view = (params.get('view') as JobView) ?? 'relevant';
  const q = params.get('q') ?? '';
  const set = (k: string, v: string | null) => setParams((p) => { if (!v) p.delete(k); else p.set(k, v); return p; }, { replace: true });

  const rows = useMemo(() => filterJobs(data ?? [], view, q), [data, view, q]);
  const counts = useMemo(() => viewCounts(data ?? []), [data]);

  if (isLoading) return <p className="muted">Loading jobs…</p>;
  if (error) return <div className="banner banner-error">Could not load jobs: {error.message}</div>;

  return (
    <section>
      <div className="page-head">
        <h1>Jobs</h1>
        <Link className="button" to="/jobs/new">+ Add a job</Link>
      </div>
      <p className="muted small">
        Collected weekly from public job-board APIs (Thursday 16:00) plus jobs you add by hand. AI screening decides which ones
        fit a junior developer; skills are extracted from every developer job.
      </p>

      <div className="toolbar">
        <div className="segmented" role="group" aria-label="Which jobs">
          {JOB_VIEWS.map((v) => (
            <button key={v.key} className={view === v.key ? 'on' : ''} title={v.help}
                    onClick={() => set('view', v.key === 'relevant' ? null : v.key)}>
              {v.label} · {counts[v.key]}
            </button>
          ))}
        </div>
        <input type="search" placeholder="Search title, company, skill…" value={q} onChange={(e) => set('q', e.target.value)} aria-label="Search jobs" />
      </div>

      <div className="table-wrap">
        <table className="clickable">
          <thead>
            <tr><th>Job</th><th className="hide-narrow">Location</th><th>Years</th><th>Skills</th><th>Posted</th></tr>
          </thead>
          <tbody>
            {rows.map((j) => (
              <tr key={j.id} onClick={() => navigate(`/jobs/${j.id}`)}>
                <td className="wrap">
                  <div className="clamp" title={j.title}><Link to={`/jobs/${j.id}`} onClick={(e) => e.stopPropagation()}>{j.title}</Link></div>
                  <div className="muted small">
                    {j.company ?? j.sourceName}
                    {j.manual && <span className="tag">added by hand</span>}
                    {j.fromAlert && <span className="tag" title="From your job-alert email – no full text unless you paste it">{j.source} alert</span>}
                    {!j.screening && <span className="tag">waiting for AI</span>}
                    {j.screening?.relevant && view !== 'relevant' && <span className="pill pill-ok">junior fit</span>}
                  </div>
                </td>
                <td className="muted wrap hide-narrow"><div className="clamp" title={j.location ?? ''}>{j.location}</div></td>
                <td className="num">{j.screening?.minYears ?? <span className="muted">–</span>}</td>
                <td className="wrap small">
                  {j.topSkills.slice(0, 4).join(', ')}
                  {j.topSkills.length > 4 && <span className="muted"> +{j.topSkills.length - 4}</span>}
                  {!j.skillsDone && j.screening && j.screening.roleType !== 'non_dev' && <span className="muted">skills pending</span>}
                </td>
                <td className="muted">{j.postedAt ? localDate(j.postedAt.slice(0, 10)) : '—'}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={5} className="muted">No jobs here.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}
