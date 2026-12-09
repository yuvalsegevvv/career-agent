import { describe, expect, it } from 'vitest';
import type { SkillRow } from '../../shared/types';
import { SKILL_STATUSES } from '../../shared/types';
import { boardColumns, DEFAULT_FOLDED, easeDots, filterSkills, parseFolded, practiceKindFor, sortSkills, statusCounts } from './skills';

const row = (over: Partial<SkillRow>): SkillRow => ({
  id: 1, name: 'X', category: 'tool', status: 'up_to_learn', statusUpdatedAt: '', aiRelevance: 0, companiesAll: 1,
  companiesRelevant: 0, jobsAll: 1, jobsRequired: 0, resumeLevel: null, ease: 3, easeNote: null, kind: 'learn',
  score: 0.1, rank: 1, recentlyPlanned: false, practiceId: null, practiceKind: null, practiceStatus: null, notes: null, notesUpdatedAt: null, ...over,
});
const rows = [
  row({ id: 1, name: 'Docker', rank: 2, score: 1.3, companiesAll: 4, ease: 4, category: 'cloud_devops' }),
  row({ id: 2, name: 'AWS', rank: 1, score: 1.4, companiesAll: 6, ease: 2, category: 'cloud_devops' }),
  row({ id: 3, name: 'JavaScript', rank: null, score: null, kind: null, status: 'already_known', companiesAll: 2, ease: null, category: 'language' }),
  row({ id: 4, name: 'Kubernetes', rank: null, score: null, kind: null, status: 'postponed', companiesAll: 2, category: 'cloud_devops' }),
];
const all = { view: 'all', status: 'any', q: '', category: 'any' } as const;

describe('filterSkills', () => {
  it('ranked view keeps only ranked skills', () => {
    expect(filterSkills(rows, { ...all, view: 'ranked' }).map((r) => r.id)).toEqual([1, 2]);
  });
  it('filters by status, category and search (case-insensitive)', () => {
    expect(filterSkills(rows, { ...all, status: 'postponed' }).map((r) => r.id)).toEqual([4]);
    expect(filterSkills(rows, { ...all, category: 'language' }).map((r) => r.id)).toEqual([3]);
    expect(filterSkills(rows, { ...all, q: ' kuBe ' }).map((r) => r.id)).toEqual([4]);
  });
});

describe('sortSkills', () => {
  it('sorts by rank with unranked last', () => {
    expect(sortSkills(rows, 'rank', false).map((r) => r.id)).toEqual([2, 1, 3, 4]);
  });
  it('sorts by companies descending, ties by name', () => {
    expect(sortSkills(rows, 'companies', true).map((r) => r.name)).toEqual(['AWS', 'Docker', 'JavaScript', 'Kubernetes']);
  });
  it('puts missing ease last in both directions', () => {
    expect(sortSkills(rows, 'ease', true).at(-1)?.id).toBe(3);
    expect(sortSkills(rows, 'ease', false).at(-1)?.id).toBe(3);
  });
  it('does not change the input array', () => {
    const copy = [...rows];
    sortSkills(rows, 'name', false);
    expect(rows).toEqual(copy);
  });
});

describe('helpers', () => {
  it('counts statuses', () => {
    expect(statusCounts(rows)).toMatchObject({ up_to_learn: 2, already_known: 1, postponed: 1, learning: 0 });
  });
  it('maps resume level to practice kind', () => {
    expect(practiceKindFor('basic')).toBe('improve');
    expect(practiceKindFor('working')).toBe('practice');
  });
});

describe('board', () => {
  it('one column per status in fixed order, empty ones included, card order kept', () => {
    const cols = boardColumns(sortSkills(rows, 'rank', false), SKILL_STATUSES);
    expect(cols.map((c) => c.status)).toEqual(SKILL_STATUSES);
    expect(cols[0].rows.map((r) => r.id)).toEqual([2, 1]);
    expect(cols.find((c) => c.status === 'learning')?.rows).toEqual([]);
    expect(cols.find((c) => c.status === 'postponed')?.rows.map((r) => r.id)).toEqual([4]);
  });
  it('folded columns: defaults, saved list, junk ignored', () => {
    expect(parseFolded(null, SKILL_STATUSES)).toEqual(DEFAULT_FOLDED);
    expect(parseFolded('["learning","nope"]', SKILL_STATUSES)).toEqual(['learning']);
    expect(parseFolded('[]', SKILL_STATUSES)).toEqual([]);
    expect(parseFolded('{bad json', SKILL_STATUSES)).toEqual(DEFAULT_FOLDED);
  });
  it('ease dots', () => {
    expect(easeDots(3)).toBe('●●●○○');
    expect(easeDots(null)).toBe('');
    expect(easeDots(9)).toBe('●●●●●');
  });
});
