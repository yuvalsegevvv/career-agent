import { useRef, useState } from 'react';
import { Link } from 'react-router';
import type { ResumeInfo, ResumeSkill, UploadResult } from '../../../shared/types';
import { localTime, relativeTime } from '../api';
import { RunNowButton } from '../components/RunNowButton';
import { LEVEL_LABEL, STATUS_LABEL } from '../labels';
import { aiStepsRunning, isRunning, useResume, useStatus, useUploadResume } from '../run';

const kb = (n: number) => (n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

export function ResumePage() {
  const { data, error, isLoading } = useResume();
  const status = useStatus();
  const resumeTask = status.data?.tasks.find((t) => t.task === 'resume_skills');

  return (
    <section>
      <h1>Resume</h1>
      <p className="muted small">
        After an upload the AI reads the resume (only when the file changed) and then re-rates every skill's “ease to learn”
        against it. Its skills count as <em>already known</em> and set how big each gap is.
      </p>

      <Upload />

      {isLoading && <p className="muted">Loading…</p>}
      {error && <div className="banner banner-error">Could not load the resume: {error.message}</div>}
      {data && (
        <>
          <Files data={data} running={isRunning(resumeTask) || aiStepsRunning(status.data)} />
          {resumeTask && (
            <p className="actions small">
              <RunNowButton t={resumeTask} label="Process now" />
              <span className="muted">Reads the PDF again only if it changed – otherwise nothing is sent to Claude.</span>
            </p>
          )}
          {data.current ? <Current c={data.current} /> : <p className="muted">No resume processed yet.</p>}
        </>
      )}
    </section>
  );
}

function Upload() {
  const upload = useUploadResume();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<UploadResult | null>(null);
  const tooBig = !!file && file.size > 5 * 1024 * 1024;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) return;
    setResult(null);
    upload.mutate(file, {
      onSuccess: (r) => { setResult(r); setFile(null); if (input.current) input.current.value = ''; },
    });
  };

  return (
    <form onSubmit={submit}>
      <h2>Upload a new version</h2>
      <div className="upload">
        <input ref={input} type="file" accept="application/pdf,.pdf" aria-label="Resume PDF"
               onChange={(e) => { setFile(e.target.files?.[0] ?? null); upload.reset(); setResult(null); }} />
        <button type="submit" className="primary" disabled={!file || tooBig || upload.isPending}>
          {upload.isPending ? 'Uploading…' : 'Upload'}
        </button>
      </div>
      <p className="muted small">PDF only, up to 5 MB. The current file is moved to <code>files/archive/</code> (nothing is deleted).</p>
      {tooBig && <div className="banner banner-warn">This file is larger than 5 MB.</div>}
      {upload.isError && <div className="banner banner-error">{upload.error.message}</div>}
      {result && <div className="banner banner-ok">{result.message}</div>}
    </form>
  );
}

function Files({ data, running }: { data: ResumeInfo; running: boolean }) {
  if (!data.files.length) return <div className="banner banner-warn">No PDF in the <code>files/</code> folder – upload one above.</div>;
  return (
    <>
      <h2>File</h2>
      <ul className="plain">
        {data.files.map((f) => (
          <li key={f.name}>
            <strong>{f.name}</strong> <span className="muted small">{kb(f.size)} · saved {localTime(f.modifiedAt)}</span>{' '}
            {f.processed ? <span className="pill pill-ok">processed</span>
              : running ? <span className="pill pill-muted">reading…</span>
              : <span className="pill pill-warn">waiting for AI (next pipeline run)</span>}
          </li>
        ))}
      </ul>
      {data.files.length > 1 && (
        <p className="muted small">More than one PDF is in the folder – the AI reads all of them as one resume. Keep only the current one.</p>
      )}
    </>
  );
}

function Current({ c }: { c: NonNullable<ResumeInfo['current']> }) {
  const p = c.profile ?? {};
  const groups = (['strong', 'working', 'basic'] as const)
    .map((lvl) => [lvl, c.skills.filter((s) => s.level === lvl)] as const).filter(([, list]) => list.length);
  return (
    <>
      <h2>What the AI read <span className="muted small">{c.fileName} · {relativeTime(c.updatedAt)}</span></h2>
      <dl className="profile">
        {p.summary && <><dt>Summary</dt><dd>{p.summary}</dd></>}
        {p.education && <><dt>Education</dt><dd>{p.education}</dd></>}
        {p.current_or_last_role && <><dt>Current or last role</dt><dd>{p.current_or_last_role}</dd></>}
        {p.years_professional_experience != null && <><dt>Paid developer experience</dt><dd>{p.years_professional_experience} years</dd></>}
      </dl>

      <h2>Skills on the resume <span className="muted small">{c.skills.length}</span></h2>
      {groups.map(([lvl, list]) => (
        <div key={lvl} className="level-group">
          <h3>{LEVEL_LABEL[lvl]} <span className="muted small">{list.length}</span></h3>
          <ul className="plain">{list.map((s) => <SkillLine key={s.id} s={s} />)}</ul>
        </div>
      ))}
    </>
  );
}

function SkillLine({ s }: { s: ResumeSkill }) {
  return (
    <li>
      <Link to={`/skills/${s.id}`}>{s.name}</Link>
      {s.category && <span className="muted small"> · {s.category}</span>}
      {s.status !== 'already_known' && <span className="tag">{STATUS_LABEL[s.status]}</span>}
      {s.evidence && <div className="evidence">{s.evidence}</div>}
    </li>
  );
}
