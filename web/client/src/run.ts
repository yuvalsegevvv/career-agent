import { useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ResumeInfo, RunnableTask, RunResult, StatusResponse, TaskStatus, UploadResult } from '../../shared/types';
import { getJson, request, sendJson } from './api';

/** True while a run started from the website has not finished (for the pipeline row: also a scheduled run in progress). */
export const isRunning = (t: TaskStatus | undefined) => !!t?.triggeredAt;

/** True while the AI steps run (scheduled pipeline or started from the website). */
export const aiStepsRunning = (s: StatusResponse | undefined) => isRunning(s?.tasks.find((t) => t.task === 'pipeline'));

/** Status, polled fast while something started from the website is running. When it finishes, all data is refreshed. */
export function useStatus() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['status'],
    queryFn: () => getJson<StatusResponse>('/api/status'),
    refetchInterval: (query) => (query.state.data?.tasks.some(isRunning) ? 5_000 : 60_000),
  });
  const running = q.data?.tasks.filter(isRunning).length ?? 0;
  const prev = useRef(running);
  useEffect(() => {
    if (running < prev.current) qc.invalidateQueries({ predicate: (x) => x.queryKey[0] !== 'status' });
    prev.current = running;
  }, [running, qc]);
  return q;
}

export function useRunNow() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (task: RunnableTask) => sendJson<RunResult>('POST', `/api/run/${task}`),
    onSettled: () => qc.invalidateQueries({ queryKey: ['status'] }),
  });
}

export function useResume() {
  return useQuery({ queryKey: ['resume'], queryFn: () => getJson<ResumeInfo>('/api/resume') });
}

export function useUploadResume() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (file: File): Promise<UploadResult> => {
      const form = new FormData();
      form.append('file', file);
      return request<UploadResult>('/api/resume', { method: 'POST', body: form });
    },
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: ['resume'] }), qc.invalidateQueries({ queryKey: ['status'] })]),
  });
}

export const REGENERATE_CONFIRM =
  "Regenerate this week's plan?\n\nThe current plan is replaced and its ticks are cleared. It uses about a minute of Claude (Sonnet) usage.";
