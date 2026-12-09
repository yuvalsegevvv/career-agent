// Data hooks for weekly plans (TanStack Query).
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { CurrentPlanResponse, PlanCheckItem, PlanDetail, PlanSummary } from '../../shared/types';
import { getJson, sendJson } from './api';

export const planKeys = {
  current: ['plans', 'current'] as const,
  list: ['plans', 'list'] as const,
  detail: (id: number) => ['plans', 'detail', id] as const,
};

export const useCurrentPlan = () =>
  useQuery({ queryKey: planKeys.current, queryFn: () => getJson<CurrentPlanResponse>('/api/plans/current') });

export const usePlanList = () =>
  useQuery({ queryKey: planKeys.list, queryFn: () => getJson<PlanSummary[]>('/api/plans') });

export const usePlan = (id: number) =>
  useQuery({ queryKey: planKeys.detail(id), queryFn: () => getJson<PlanDetail>(`/api/plans/${id}`), enabled: Number.isFinite(id) });

interface Toggle { planId: number; itemId: number; done: boolean }

/** Pure: the plan with one item (plan_items.id) ticked / unticked – for the optimistic update. */
export function withToggle(plan: PlanDetail, t: Toggle): PlanDetail {
  let delta = 0;
  const flip = <T extends { id: number; done: boolean }>(x: T): T => {
    if (x.id !== t.itemId || x.done === t.done) return x;
    delta += t.done ? 1 : -1;
    return { ...x, done: t.done };
  };
  const list = (xs: PlanCheckItem[]) => xs.map(flip);
  const quest = plan.quest && { ...plan.quest, steps: list(plan.quest.steps), criteria: list(plan.quest.criteria) };
  const codingQuest = plan.codingQuest && { ...plan.codingQuest, criteria: list(plan.codingQuest.criteria) };
  const reading = plan.reading.map(flip);
  return { ...plan, quest, codingQuest, reading, completion: { ...plan.completion, done: plan.completion.done + delta } };
}

/** Writes a plan into every cache entry that shows it. */
function putPlan(qc: QueryClient, plan: PlanDetail) {
  qc.setQueryData<PlanDetail>(planKeys.detail(plan.id), plan);
  qc.setQueryData<CurrentPlanResponse>(planKeys.current, (cur) => (cur?.plan?.id === plan.id ? { ...cur, plan } : cur));
}

/** Tick / untick: updates the screen at once, then saves; on error the old state comes back. */
export function useToggleProgress() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (t: Toggle) =>
      sendJson<PlanDetail>('PUT', `/api/plans/${t.planId}/items/${t.itemId}`, { done: t.done }),
    onMutate: async (t) => {
      await qc.cancelQueries({ queryKey: ['plans'] });
      const before = {
        detail: qc.getQueryData<PlanDetail>(planKeys.detail(t.planId)),
        current: qc.getQueryData<CurrentPlanResponse>(planKeys.current),
      };
      const base = before.detail ?? (before.current?.plan?.id === t.planId ? before.current.plan : undefined);
      if (base) putPlan(qc, withToggle(base, t));
      return before;
    },
    onError: (_err, t, before) => {
      if (before?.detail) qc.setQueryData(planKeys.detail(t.planId), before.detail);
      if (before?.current) qc.setQueryData(planKeys.current, before.current);
    },
    onSuccess: (plan) => putPlan(qc, plan),
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: planKeys.list }), qc.invalidateQueries({ queryKey: ['learned'] })]),
  });
}
