import { useQuery } from '@tanstack/react-query';
import type { LearnedItem, LearnedKind } from '../../shared/types';
import { getJson } from './api';

export const LEARNED_LABEL: Record<LearnedKind, string> = { reading: 'Read', video: 'Watched', quest: 'Quest finished', coding: 'Coding quest done (no AI)', practice: 'Practice done' };
export const LEARNED_ICON: Record<LearnedKind, string> = { reading: '📄', video: '▶', quest: '🏁', coding: '⌨', practice: '🛠' };

/** Items marked done (all, or for one skill). Refreshed whenever a tick or practice status changes. */
export function useLearned(skillId?: number) {
  return useQuery({
    queryKey: ['learned', skillId ?? 'all'],
    queryFn: () => getJson<LearnedItem[]>(`/api/learned${skillId ? `?skillId=${skillId}` : ''}`),
  });
}

/** Pure: counts per kind, for the summary line. */
export function learnedCounts(items: LearnedItem[]): Record<LearnedKind, number> {
  const c: Record<LearnedKind, number> = { reading: 0, video: 0, quest: 0, coding: 0, practice: 0 };
  for (const i of items) c[i.kind]++;
  return c;
}
