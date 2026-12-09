import { describe, expect, it } from 'vitest';
import type { JobRow, JobScreening } from '../../shared/types';
import { filterJobs, viewCounts } from './jobs';

const scr = (over: Partial<JobScreening>): JobScreening =>
  ({ relevant: false, roleType: 'software_dev', seniority: null, minYears: null, locationOk: true, reason: null, screenedAt: '', ...over });
const job = (id: number, over: Partial<JobRow>): JobRow => ({
  id, company: 'Acme', title: 'Developer', location: 'Tel Aviv', isRemote: false, source: 'greenhouse', sourceName: 'Acme',
  url: null, applyUrl: null, postedAt: null, fetchedAt: '', manual: false, skillsDone: true, screening: null, topSkills: [], ...over,
});
const rows = [
  job(1, { screening: scr({ relevant: true }), topSkills: ['TypeScript'] }),
  job(2, { screening: scr({ relevant: false, minYears: 5 }), title: 'Backend Engineer' }),
  job(3, { screening: scr({ roleType: 'non_dev' }), title: 'Account Executive' }),
  job(4, { screening: null, title: 'QA Engineer', company: 'Wix' }),
];

describe('filterJobs', () => {
  it('splits jobs into views', () => {
    expect(filterJobs(rows, 'relevant', '').map((j) => j.id)).toEqual([1]);
    expect(filterJobs(rows, 'dev', '').map((j) => j.id)).toEqual([1, 2]);
    expect(filterJobs(rows, 'waiting', '').map((j) => j.id)).toEqual([4]);
    expect(filterJobs(rows, 'all', '').map((j) => j.id)).toEqual([1, 2, 3, 4]);
  });
  it('searches title, company and skills', () => {
    expect(filterJobs(rows, 'all', 'typescript').map((j) => j.id)).toEqual([1]);
    expect(filterJobs(rows, 'all', ' wix ').map((j) => j.id)).toEqual([4]);
    expect(filterJobs(rows, 'all', 'engineer').map((j) => j.id)).toEqual([2, 4]);
  });
  it('counts each view', () => {
    expect(viewCounts(rows)).toEqual({ relevant: 1, dev: 2, all: 4, waiting: 1 });
  });
});
