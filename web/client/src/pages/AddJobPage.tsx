import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { classifyJobUrl } from '../../../shared/jobUrl';
import type { AddJobResult } from '../../../shared/types';
import { useAddJob } from '../jobs';

/** Live hint for the link field – the server makes the real decision with the same rules. */
function linkHint(url: string): { tone: 'ok' | 'warn' | 'muted'; text: string; needsText: boolean } | null {
  if (!url.trim()) return null;
  const info = classifyJobUrl(url);
  switch (info.kind) {
    case 'invalid': return { tone: 'warn', text: 'Not a valid link yet.', needsText: true };
    case 'ats': return { tone: 'ok', text: `${info.ats} job – it will be fetched from the public ${info.ats} API (company “${info.board}”). Nothing else needed.`, needsText: false };
    case 'ats_unknown_board': return { tone: 'muted', text: `Greenhouse job on ${info.host} – it will be fetched if the company is one of the known Greenhouse boards. Otherwise paste the text below.`, needsText: false };
    case 'blocked': return { tone: 'warn', text: `${info.site} is never fetched (its terms forbid automated access). Paste the job text, company and title below – the link is kept for reference.`, needsText: true };
    case 'other': return { tone: 'warn', text: `${info.host} is not a supported job board, so it is not fetched. Paste the job text, company and title below.`, needsText: true };
  }
}

export function AddJobPage() {
  const [params] = useSearchParams();   // prefilled from a job page (job from an alert email: paste its text)
  const [form, setForm] = useState({ url: params.get('url') ?? '', company: params.get('company') ?? '', title: params.get('title') ?? '',
                                     location: params.get('location') ?? '', text: '' });
  const [result, setResult] = useState<AddJobResult | null>(null);
  const add = useAddJob();
  const navigate = useNavigate();
  const hint = useMemo(() => linkHint(form.url), [form.url]);
  const needsText = !form.url.trim() || hint?.needsText;
  const field = (k: keyof typeof form) => ({
    value: form[k],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm((f) => ({ ...f, [k]: e.target.value })),
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setResult(null);
    add.mutate(form, {
      onSuccess: (r) => (r.status === 'added' && !r.note ? navigate(`/jobs/${r.jobId}`) : setResult(r)),
    });
  };

  return (
    <section className="narrow">
      <p className="small"><Link to="/jobs">← Jobs</Link></p>
      <h1>Add a job</h1>
      <p className="muted small">
        Paste a link from <strong>Greenhouse, Lever, Ashby or SmartRecruiters</strong> and the job is fetched through their public
        API. For any other site (LinkedIn, Indeed, Drushim, AllJobs, Facebook, company sites) nothing is fetched – paste the job
        text instead. AI screening and skill extraction start right after you add it (a minute or two).
      </p>

      <form onSubmit={submit} className="form">
        <label>Job link <input type="url" placeholder="https://…" {...field('url')} /></label>
        {hint && <div className={'hint hint-' + hint.tone}>{hint.text}</div>}

        <fieldset className={needsText ? '' : 'optional'}>
          <legend>{needsText ? 'Job details' : 'Job details (only used if fetching fails)'}</legend>
          <div className="row">
            <label>Company <input required={!!needsText} {...field('company')} /></label>
            <label>Job title <input required={!!needsText} {...field('title')} /></label>
          </div>
          <label>Location <input placeholder="e.g. Tel Aviv, hybrid" {...field('location')} /></label>
          <label>Job text
            <textarea rows={12} required={!!needsText} minLength={needsText ? 80 : undefined}
                      placeholder="Paste the full job description…" {...field('text')} />
          </label>
        </fieldset>

        {add.isError && <div className="banner banner-error">{add.error.message}</div>}
        {result && (
          <div className={'banner ' + (result.status === 'exists' ? 'banner-warn' : 'banner-ok')}>
            {result.status === 'added' ? 'Added. ' : result.status === 'updated' ? 'Updated. ' : 'Already in the list. '}
            {result.note && <>{result.note} </>}
            <Link to={`/jobs/${result.jobId}`}>Open the job →</Link>
          </div>
        )}
        <div className="actions">
          <button type="submit" className="primary" disabled={add.isPending}>{add.isPending ? 'Adding…' : 'Add job'}</button>
        </div>
      </form>
    </section>
  );
}
