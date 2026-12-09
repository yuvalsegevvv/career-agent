// Data hooks + pure list helpers for skills and practice items.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  PracticeItem, PracticeKind, PracticeResponse, PracticeStatus, SkillDetail, SkillRow, SkillStatus,
} from '../../shared/types';
import { getJson, sendJson } from './api';

export const skillKeys = {
  list: ['skills', 'list'] as const,
  detail: (id: number) => ['skills', 'detail', id] as const,
  practice: ['practice'] as const,
};

export const useSkills = () => useQuery({ queryKey: skillKeys.list, queryFn: () => getJson<SkillRow[]>('/api/skills') });
export const useSkill = (id: number) =>
  useQuery({ queryKey: skillKeys.detail(id), queryFn: () => getJson<SkillDetail>(`/api/skills/${id}`), enabled: Number.isFinite(id) });
export const usePractice = () => useQuery({ queryKey: skillKeys.practice, queryFn: () => getJson<PracticeResponse>('/api/practice') });

/** Everything that shows a status / ranking / practice item is refreshed after a change. */
function useRefreshAll() {
  const qc = useQueryClient();
  return () => Promise.all([
    qc.invalidateQueries({ queryKey: ['skills'] }),
    qc.invalidateQueries({ queryKey: ['plans'] }),
    qc.invalidateQueries({ queryKey: ['practice'] }),
    qc.invalidateQueries({ queryKey: ['status'] }),
    qc.invalidateQueries({ queryKey: ['learned'] }),
  ]);
}

export function useSetSkillStatus() {
  const qc = useQueryClient();
  const refresh = useRefreshAll();
  return useMutation({
    mutationFn: ({ id, status }: { id: number; status: SkillStatus }) => sendJson<SkillRow>('PUT', `/api/skills/${id}/status`, { status }),
    onSuccess: (row) => {
      qc.setQueryData<SkillRow[]>(skillKeys.list, (rows) => rows?.map((r) => (r.id === row.id ? row : r)));
      return refresh();
    },
  });
}

export function useSetSkillNotes() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, notes }: { id: number; notes: string }) => sendJson<SkillRow>('PUT', `/api/skills/${id}/notes`, { notes }),
    onSuccess: (row) => {
      qc.setQueryData<SkillRow[]>(skillKeys.list, (rows) => rows?.map((r) => (r.id === row.id ? row : r)));
      return qc.invalidateQueries({ queryKey: skillKeys.detail(row.id) });
    },
  });
}

export function useAddPractice() {
  const refresh = useRefreshAll();
  return useMutation({
    mutationFn: ({ skillId, kind }: { skillId: number; kind: PracticeKind }) => sendJson<PracticeItem>('POST', '/api/practice', { skillId, kind }),
    onSuccess: () => refresh(),
  });
}

export function useSetPracticeStatus() {
  const refresh = useRefreshAll();
  return useMutation({
    mutationFn: ({ id, status }: { id: number; status: PracticeStatus }) => sendJson<PracticeItem>('PUT', `/api/practice/${id}`, { status }),
    onSuccess: () => refresh(),
  });
}

/** basic → improve, working / strong → practice. */
export const practiceKindFor = (level: SkillRow['resumeLevel']): PracticeKind => (level === 'basic' ? 'improve' : 'practice');

// ---------- list filtering / sorting (pure, tested) ----------
export type SkillView = 'ranked' | 'all';
export type SortKey = 'rank' | 'name' | 'companies' | 'ease' | 'ai' | 'score' | 'status';
export interface SkillFilter { view: SkillView; status: SkillStatus | 'any'; q: string; category: string | 'any' }

export function filterSkills(rows: SkillRow[], f: SkillFilter): SkillRow[] {
  const q = f.q.trim().toLowerCase();
  return rows.filter((r) =>
    (f.view === 'all' || r.rank != null)
    && (f.status === 'any' || r.status === f.status)
    && (f.category === 'any' || r.category === f.category)
    && (!q || r.name.toLowerCase().includes(q)));
}

const nullsLast = (a: number | null, b: number | null, dir: 1 | -1) =>
  a == null && b == null ? 0 : a == null ? 1 : b == null ? -1 : (a - b) * dir;

export function sortSkills(rows: SkillRow[], key: SortKey, desc: boolean): SkillRow[] {
  const d: 1 | -1 = desc ? -1 : 1;
  const cmp: Record<SortKey, (a: SkillRow, b: SkillRow) => number> = {
    rank: (a, b) => nullsLast(a.rank, b.rank, d),
    score: (a, b) => nullsLast(a.score, b.score, d),
    ease: (a, b) => nullsLast(a.ease, b.ease, d),
    ai: (a, b) => nullsLast(a.aiRelevance, b.aiRelevance, d),
    companies: (a, b) => (a.companiesAll - b.companiesAll) * d || (a.companiesRelevant - b.companiesRelevant) * d,
    name: (a, b) => a.name.localeCompare(b.name) * d,
    status: (a, b) => a.status.localeCompare(b.status) * d,
  };
  // ties: keep ranking order, then name
  return [...rows].sort((a, b) => cmp[key](a, b) || nullsLast(a.rank, b.rank, 1) || a.name.localeCompare(b.name));
}

// ---------- board (Notion / Airtable style kanban by status) ----------
export type SkillLayout = 'table' | 'board';
export interface BoardColumn { status: SkillStatus; rows: SkillRow[] }

/** One column per status (fixed order, empty ones too); cards keep the order they come in (already sorted). */
export function boardColumns(rows: SkillRow[], statuses: readonly SkillStatus[]): BoardColumn[] {
  const by = new Map<SkillStatus, SkillRow[]>(statuses.map((s) => [s, []]));
  for (const r of rows) by.get(r.status)?.push(r);
  return statuses.map((status) => ({ status, rows: by.get(status)! }));
}

/** Columns folded by default: the long, rarely changed ones. */
export const DEFAULT_FOLDED: SkillStatus[] = ['rejected', 'already_known'];

/** Folded columns, remembered in localStorage (bad / missing value → defaults). */
export function parseFolded(raw: string | null, statuses: readonly SkillStatus[]): SkillStatus[] {
  try {
    const v: unknown = raw == null ? DEFAULT_FOLDED : JSON.parse(raw);
    return Array.isArray(v) ? v.filter((s): s is SkillStatus => statuses.includes(s as SkillStatus)) : DEFAULT_FOLDED;
  } catch { return DEFAULT_FOLDED; }
}

/** 1–5 ease as dots, e.g. 3 → "●●●○○". */
export const easeDots = (ease: number | null) => (ease == null ? '' : '●'.repeat(Math.max(0, Math.min(5, ease))) + '○'.repeat(5 - Math.max(0, Math.min(5, ease))));

export function statusCounts(rows: SkillRow[]): Record<SkillStatus, number> {
  const out = { up_to_learn: 0, learning: 0, done_learning: 0, postponed: 0, rejected: 0, already_known: 0 };
  for (const r of rows) out[r.status]++;
  return out;
}
