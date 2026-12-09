// Data hooks + pure filter for jobs.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AddJobRequest, AddJobResult, JobDetail, JobRow } from '../../shared/types';
import { getJson, sendJson } from './api';

export const jobKeys = { list: ['jobs', 'list'] as const, detail: (id: number) => ['jobs', 'detail', id] as const };

export const useJobs = () => useQuery({ queryKey: jobKeys.list, queryFn: () => getJson<JobRow[]>('/api/jobs') });
export const useJob = (id: number) =>
  useQuery({ queryKey: jobKeys.detail(id), queryFn: () => getJson<JobDetail>(`/api/jobs/${id}`), enabled: Number.isFinite(id) });

export function useAddJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: AddJobRequest) => sendJson<AddJobResult>('POST', '/api/jobs/manual', body),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: ['jobs'] }), qc.invalidateQueries({ queryKey: ['status'] })]),
  });
}

export type JobView = 'relevant' | 'dev' | 'all' | 'waiting';
export const JOB_VIEWS: { key: JobView; label: string; help: string }[] = [
  { key: 'relevant', label: 'Relevant', help: 'AI screening says it fits a junior developer in Israel / remote' },
  { key: 'dev', label: 'All developer jobs', help: 'every software role, also the ones asking for more experience' },
  { key: 'all', label: 'Everything', help: 'including non-developer roles' },
  { key: 'waiting', label: 'Waiting for AI', help: 'not screened yet – the screening runs hourly at :10' },
];

export function filterJobs(rows: JobRow[], view: JobView, q: string): JobRow[] {
  const needle = q.trim().toLowerCase();
  return rows.filter((j) => {
    const s = j.screening;
    const inView = view === 'all' ? true
      : view === 'waiting' ? !s
      : view === 'relevant' ? !!s?.relevant
      : !!s && s.roleType !== 'non_dev';
    if (!inView) return false;
    if (!needle) return true;
    return [j.title, j.company, j.location, ...j.topSkills].some((v) => v?.toLowerCase().includes(needle));
  });
}

export function viewCounts(rows: JobRow[]): Record<JobView, number> {
  return {
    relevant: filterJobs(rows, 'relevant', '').length,
    dev: filterJobs(rows, 'dev', '').length,
    all: rows.length,
    waiting: filterJobs(rows, 'waiting', '').length,
  };
}
