import { describe, expect, it } from 'vitest';
import type { LearnedItem } from '../../shared/types';
import { learnedCounts } from './learned';

const item = (id: number, kind: LearnedItem['kind']): LearnedItem =>
  ({ id, kind, title: 't', url: null, skillId: null, skillName: null, planId: null, weekStart: null, doneAt: '2026-12-06T10:00:00Z' });

describe('learnedCounts', () => {
  it('counts per kind', () => {
    expect(learnedCounts([item(1, 'video'), item(2, 'video'), item(3, 'quest')])).toEqual({ reading: 0, video: 2, quest: 1, coding: 0, practice: 0 });
  });
});
