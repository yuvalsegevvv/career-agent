import { describe, expect, it } from 'vitest';
import { alertJobRef, classifyJobUrl, matchGreenhouseBoard } from './jobUrl';

const U = '0d67911a-0182-4806-808f-6e4444cfee7f';

describe('classifyJobUrl – ATS links (fetched through the public API)', () => {
  it.each([
    ['https://boards.greenhouse.io/riskified/jobs/8961954002', { ats: 'greenhouse', board: 'riskified', jobId: '8961954002' }],
    ['https://job-boards.greenhouse.io/wizinc/jobs/123456?gh_src=x', { ats: 'greenhouse', board: 'wizinc', jobId: '123456' }],
    ['https://boards.eu.greenhouse.io/nice/jobs/5056086101?gh_jid=5056086101', { ats: 'greenhouse', board: 'nice', jobId: '5056086101' }],
    ['https://boards.greenhouse.io/embed/job_app?for=gongio&token=777', { ats: 'greenhouse', board: 'gongio', jobId: '777' }],
    [`https://jobs.lever.co/cloudinary/${U}`, { ats: 'lever', board: 'cloudinary', jobId: U }],
    [`https://jobs.lever.co/cloudinary/${U.toUpperCase()}/apply`, { ats: 'lever', board: 'cloudinary', jobId: U }],
    [`https://jobs.eu.lever.co/acme/${U}`, { ats: 'lever', board: 'acme', jobId: U, region: 'eu' }],
    [`https://jobs.ashbyhq.com/finout/${U}/application`, { ats: 'ashby', board: 'finout', jobId: U }],
    ['https://jobs.smartrecruiters.com/Armis/743999654168811-qa-team-leader', { ats: 'smartrecruiters', board: 'Armis', jobId: '743999654168811' }],
  ])('%s', (url, want) => {
    expect(classifyJobUrl(url)).toMatchObject({ kind: 'ats', ...want });
  });
});

describe('classifyJobUrl – never fetched', () => {
  it.each([
    ['https://www.linkedin.com/jobs/view/123', 'LinkedIn'],
    ['https://il.indeed.com/viewjob?jk=abc', 'Indeed'],
    ['https://www.drushim.co.il/job/123/', 'Drushim'],
    ['https://www.alljobs.co.il/Search/UploadSingle.aspx?JobID=1', 'AllJobs'],
    ['https://m.facebook.com/groups/1/posts/2', 'Facebook'],
  ])('%s is blocked (%s)', (url, site) => {
    expect(classifyJobUrl(url)).toMatchObject({ kind: 'blocked', site });
  });

  it('a site that only looks similar is not blocked', () => {
    expect(classifyJobUrl('https://notlinkedin.com/x')).toMatchObject({ kind: 'other', host: 'notlinkedin.com' });
  });
  it('unknown sites are "other"', () => {
    expect(classifyJobUrl('https://careers.example.com/jobs/42')).toMatchObject({ kind: 'other', host: 'careers.example.com' });
  });
  it('a greenhouse URL that is not a job page is "other"', () => {
    expect(classifyJobUrl('https://boards.greenhouse.io/riskified')).toMatchObject({ kind: 'other' });
  });
  it('rejects non-http and garbage', () => {
    expect(classifyJobUrl('javascript:alert(1)')).toEqual({ kind: 'invalid' });
    expect(classifyJobUrl('not a url')).toEqual({ kind: 'invalid' });
    expect(classifyJobUrl('ftp://x.com/a')).toEqual({ kind: 'invalid' });
  });
  it('does not accept path tricks as a board', () => {
    expect(classifyJobUrl('https://boards.greenhouse.io/%2e%2e/jobs/1').kind).not.toBe('ats');
  });
});

describe('company career pages with ?gh_jid=', () => {
  it('detects the Greenhouse job id', () => {
    expect(classifyJobUrl('https://www.riskified.com/careers/job-description/?gh_jid=8944496002'))
      .toMatchObject({ kind: 'ats_unknown_board', jobId: '8944496002', host: 'riskified.com' });
  });
  it('matches the board by host, preferring the longest slug', () => {
    expect(matchGreenhouseBoard('riskified.com', ['nice', 'riskified', 'via'])).toBe('riskified');
    expect(matchGreenhouseBoard('careers.transmitsecurity.com', ['transmitsecurity', 'saltsecurity'])).toBe('transmitsecurity');
    expect(matchGreenhouseBoard('example.com', ['riskified'])).toBeNull();
  });
});

describe('alertJobRef – job ids of alert-email sites (same keys as the email intake)', () => {
  it('reads LinkedIn, Indeed, Drushim and AllJobs posting links', () => {
    expect(alertJobRef('https://www.linkedin.com/jobs/view/junior-dev-at-acme-4012345678/?trk=x')).toEqual({ source: 'linkedin', externalId: '4012345678' });
    expect(alertJobRef('https://www.linkedin.com/jobs/search/?currentJobId=4012345678')).toEqual({ source: 'linkedin', externalId: '4012345678' });
    expect(alertJobRef('https://il.indeed.com/viewjob?jk=0123456789ABCDEF&from=x')).toEqual({ source: 'indeed', externalId: '0123456789abcdef' });
    expect(alertJobRef('https://www.drushim.co.il/job/31234567/abcd/')).toEqual({ source: 'drushim', externalId: '31234567' });
    expect(alertJobRef('https://www.alljobs.co.il/Search/UploadSingle.aspx?JobID=9876543')).toEqual({ source: 'alljobs', externalId: '9876543' });
  });
  it('ignores other links and look-alike hosts', () => {
    expect(alertJobRef('https://www.linkedin.com/feed/')).toBeNull();
    expect(alertJobRef('https://evil-linkedin.com/jobs/view/4012345678/')).toBeNull();
    expect(alertJobRef('not a url')).toBeNull();
  });
});
