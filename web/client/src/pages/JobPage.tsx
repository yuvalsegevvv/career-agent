import { Link, useParams } from 'react-router';
import type { JobDetail } from '../../../shared/types';
import { localDate, localTime } from '../api';
import { LEVEL_LABEL, STATUS_LABEL } from '../labels';
import { useJob } from '../jobs';
import { aiStepsRunning, useStatus } from '../run';

export function JobPage() {
  const id = Number(useParams().id);
  const { data, error, isLoading } = useJob(id);
  return (
    <section>
      <p className="small"><Link to="/jobs">← Jobs</Link></p>
      {isLoading && <p className="muted">Loading…</p>}
      {error && <div className="banner banner-error">Could not load the job: {error.message}</div>}
      {data && <JobBody j={data} />}
    </section>
  );
}

function JobBody({ j }: { j: JobDetail }) {
  const s = j.screening;
  const running = aiStepsRunning(useStatus().data);
  return (
    <>
      <h1 className="job-title">{j.title}</h1>
      <p className="muted">
        {j.company ?? j.sourceName}{j.location ? ` · ${j.location.slice(0, 160)}` : ''}
        {j.postedAt && ` · posted ${localDate(j.postedAt.slice(0, 10))}`}
      </p>
      <p className="actions">
        {j.url && <a className="button" href={j.url} target="_blank" rel="noopener noreferrer">Original post ↗</a>}
        {j.applyUrl && j.applyUrl !== j.url && <a className="button" href={j.applyUrl} target="_blank" rel="noopener noreferrer">Apply ↗</a>}
        <span className="muted small">source: {j.fromAlert ? `your ${j.sourceName?.replace(/ job alert$/, '') ?? j.source} job-alert email` : j.manual ? 'added by hand' : j.sourceName ?? j.source} ({j.source})</span>
      </p>

      <h2>AI screening</h2>
      {s ? (
        <div className={'screening ' + (s.relevant ? 'screening-yes' : 'screening-no')}>
          <strong>{s.relevant ? 'Fits a junior developer' : 'Not a fit'}</strong>
          {s.reason && <span> – {s.reason}</span>}
          <div className="muted small">
            {s.roleType && <>role: {s.roleType.replace(/_/g, ' ')} · </>}
            {s.seniority && <>seniority: {s.seniority} · </>}
            years required: {s.minYears ?? 'not stated'} · location ok: {s.locationOk == null ? '?' : s.locationOk ? 'yes' : 'no'}
            {' · '}screened {localTime(s.screenedAt)}
          </div>
        </div>
      ) : (
        <p className="muted">{running ? 'AI screening is running now – this page updates when it finishes.' : 'Waiting for AI screening – the next pipeline run (Sun–Thu 10:30 / 16:00) does it, or “Run AI steps now” on the Status page.'}</p>
      )}

      <h2>Skills it asks for <span className="muted small">{j.skills.length}</span></h2>
      {j.skills.length ? (
        <div className="skill-chips">
          {j.skills.map((k) => (
            <Link key={k.id} to={`/skills/${k.id}`} className={'skill-chip' + (k.importance === 'required' ? ' required' : '')}
                  title={`${k.importance === 'required' ? 'required' : 'nice to have'} · ${STATUS_LABEL[k.status]}${k.resumeLevel ? ` · on your resume (${LEVEL_LABEL[k.resumeLevel]})` : ''}`}>
              {k.name}
              {k.resumeLevel ? <span className="have" aria-label="on your resume">✓</span> : null}
            </Link>
          ))}
        </div>
      ) : (
        <p className="muted">{s && s.roleType === 'non_dev' ? 'Not a developer role – skills are not extracted.' : running ? 'Skills are being extracted now.' : 'Skills are extracted right after screening.'}</p>
      )}
      {j.skills.length > 0 && <p className="muted small">Bold = required. ✓ = on your resume.</p>}

      <h2>Description</h2>
      {j.fromAlert && (j.description?.length ?? 0) < 400 && (
        <div className="hint hint-muted">
          Alert emails only show the title{j.description ? ' and a few words' : ''} – the posting itself is never fetched (the site forbids it).
          For a better screening, open the original post, copy its text and{' '}
          <Link to={`/jobs/new?${new URLSearchParams({ url: j.url ?? '', company: j.company ?? '', title: j.title, location: j.location ?? '' })}`}>paste it here →</Link>
        </div>
      )}
      {j.description ? <div className="description">{j.description}</div> : <p className="muted">No description stored.</p>}
    </>
  );
}
