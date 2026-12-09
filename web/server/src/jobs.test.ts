import { describe, expect, it } from 'vitest';
import { classifyJobUrl } from '../../shared/jobUrl.js';
import { AddJobBody, manualExternalId, planAddJob } from './jobs.js';

const TEXT = 'We are looking for a junior backend developer. '.repeat(3);
const plan = (raw: Record<string, string>) => {
  const body = AddJobBody.parse(raw);
  return planAddJob(body, body.url ? classifyJobUrl(body.url) : null, ['riskified', 'nice']);
};

describe('planAddJob', () => {
  it('fetches a public ATS link', () => {
    expect(plan({ url: 'https://boards.greenhouse.io/riskified/jobs/123' }))
      .toMatchObject({ mode: 'fetch', ats: 'greenhouse', board: 'riskified', jobId: '123', fallbackText: false });
  });
  it('resolves a ?gh_jid= company page to a known board', () => {
    expect(plan({ url: 'https://www.riskified.com/careers/job-description/?gh_jid=8944496002' }))
      .toMatchObject({ mode: 'fetch', board: 'riskified', jobId: '8944496002' });
  });
  it('never fetches LinkedIn – needs pasted text', () => {
    const p = plan({ url: 'https://www.linkedin.com/jobs/view/1' });
    expect(p.mode).toBe('reject');
    expect(p).toMatchObject({ message: expect.stringContaining('LinkedIn is never fetched') });
  });
  it('LinkedIn + pasted text + company + title → saved as text, link kept', () => {
    expect(plan({ url: 'https://www.linkedin.com/jobs/view/1', text: TEXT, company: 'Acme', title: 'Backend Developer' }))
      .toMatchObject({ mode: 'text', url: 'https://www.linkedin.com/jobs/view/1', note: expect.stringContaining('LinkedIn') });
  });
  it('text without company/title is rejected', () => {
    expect(plan({ url: 'https://careers.example.com/1', text: TEXT }).mode).toBe('reject');
    expect(plan({ text: TEXT }).mode).toBe('reject');
  });
  it('text alone with company and title is fine (no note)', () => {
    expect(plan({ text: TEXT, company: 'Acme', title: 'Dev' })).toEqual({ mode: 'text' });
  });
  it('too short text is rejected', () => {
    expect(plan({ text: 'short', company: 'Acme', title: 'Dev' }).mode).toBe('reject');
  });
  it('empty strings count as missing', () => {
    expect(plan({ url: '', text: '', company: '', title: '' }).mode).toBe('reject');
  });
  it('invalid link is rejected', () => {
    expect(plan({ url: 'javascript:alert(1)', text: TEXT, company: 'A', title: 'B' })).toMatchObject({ mode: 'reject' });
  });
  it('ATS link + text keeps text as fallback', () => {
    expect(plan({ url: 'https://boards.greenhouse.io/nice/jobs/5', text: TEXT, company: 'NICE', title: 'Dev' }))
      .toMatchObject({ mode: 'fetch', fallbackText: true });
  });
});

describe('manualExternalId', () => {
  it('uses the link without its #fragment', () => {
    expect(manualExternalId('https://x.com/job/1#apply', 'a')).toBe('url:https://x.com/job/1');
  });
  it('hashes the text ignoring case and whitespace', () => {
    expect(manualExternalId(undefined, 'Hello   World\n')).toBe(manualExternalId(undefined, 'hello world'));
    expect(manualExternalId(undefined, 'a')).toMatch(/^text:[0-9a-f]{32}$/);
  });
});
