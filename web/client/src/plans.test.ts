import { describe, expect, it } from 'vitest';
import type { PlanDetail } from '../../shared/types';
import { withToggle } from './plans';

const ck = (id: number, done = false) => ({ id, text: `item ${id}`, done });
const plan = {
  id: 1,
  quest: { steps: [ck(1, true), ck(2), ck(3, true)], criteria: [ck(4)] },
  codingQuest: { criteria: [ck(5)] },
  reading: [{ ...ck(6, true), title: 'R' }],
  completion: { done: 3, total: 6 },
} as unknown as PlanDetail;

describe('withToggle', () => {
  it('ticks an item by id', () => {
    const p = withToggle(plan, { planId: 1, itemId: 2, done: true });
    expect(p.quest?.steps.map((s) => s.done)).toEqual([true, true, true]);
    expect(p.completion).toEqual({ done: 4, total: 6 });
  });
  it('unticks a reading', () => {
    const p = withToggle(plan, { planId: 1, itemId: 6, done: false });
    expect(p.reading[0].done).toBe(false);
    expect(p.completion.done).toBe(2);
  });
  it('ticking twice does not double count', () => {
    const p = withToggle(plan, { planId: 1, itemId: 1, done: true });
    expect(p.completion.done).toBe(3);
  });
  it('ticks a coding-quest criterion; works on a plan without a coding quest', () => {
    expect(withToggle(plan, { planId: 1, itemId: 5, done: true }).codingQuest?.criteria[0].done).toBe(true);
    const noCoding = { ...plan, codingQuest: null } as PlanDetail;
    expect(withToggle(noCoding, { planId: 1, itemId: 4, done: true }).completion.done).toBe(4);
  });
  it('does not change the original plan', () => {
    withToggle(plan, { planId: 1, itemId: 4, done: true });
    expect(plan.quest?.criteria[0].done).toBe(false);
  });
});
