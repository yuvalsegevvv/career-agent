import { describe, expect, it } from 'vitest';
import { toPlanDetail, type ItemRow, type PlanRow, type PlanSkillRow, type QuestRow } from './plans.js';

const plan: PlanRow = { id: 1, week_start: '2026-12-06', created_at: '2026-12-05T09:44:00.000Z', model: 'sonnet/medium' };
const skills: PlanSkillRow[] = [
  { skill_id: 55, rank: 2, kind: 'learn', why: 'w2', weekly_goal: 'g2', name: 'Docker', status: 'up_to_learn', companies: 4, ease: 4, ai_relevance: 1 },
  { skill_id: 93, rank: 1, kind: 'learn', why: 'w1', weekly_goal: 'g1', name: 'AI agents', status: 'learning', companies: 3, ease: 4, ai_relevance: 3 },
];
const quest = (over: Partial<QuestRow> = {}): QuestRow => ({
  id: 10, kind: 'project', title: 'Q', summary: 's', deliverable: 'd', ai_workflow_angle: 'ai', estimated_hours: '8.0',
  language: null, why_language: null, problem: null, function_signature: null, file_name: null, target_lines: null,
  estimated_minutes: null, integration: null, skill_ids: [55, 93], ...over,
});
let nextId = 100;
const item = (quest_id: number | null, item_type: ItemRow['item_type'], position: number, text: string, over: Partial<ItemRow> = {}): ItemRow => ({
  id: nextId++, quest_id, item_type, position, text, detail: null, url: null, skill_id: null, skill_name: null, minutes: null,
  url_ok: null, url_status: null, channel: null, video_id: null, views: null, published: null, done_at: null, ...over,
});
const items: ItemRow[] = [
  item(10, 'step', 1, 'b', { done_at: '2026-12-07T10:00:00Z' }), item(10, 'step', 0, 'a'), item(10, 'step', 2, 'c'),
  item(10, 'criterion', 0, 'x'), item(10, 'criterion', 1, 'y'),
  item(null, 'reading', 0, 'R1', { url: 'https://example.com/1', skill_id: 93, skill_name: 'AI agents', detail: 'r', minutes: 20, url_ok: true, url_status: '200' }),
  item(null, 'video', 1, 'V', { url: 'https://www.youtube.com/watch?v=abcdefghijk', skill_id: 93, skill_name: 'AI agents', detail: 'v',
                                minutes: 18, channel: 'Chan', video_id: 'abcdefghijk', views: '1200', published: '2026-03-01', done_at: new Date() }),
];

describe('toPlanDetail', () => {
  it('orders skills by rank and lists by position, with ids and done flags', () => {
    const d = toPlanDetail(plan, skills, [quest()], items);
    expect(d.topSkills.map((s) => s.skillId)).toEqual([93, 55]);
    expect(d.topSkills[0]).toMatchObject({ status: 'learning', companies: 3, ease: 4, weeklyGoal: 'g1' });
    expect(d.quest?.steps.map((s) => [s.text, s.done])).toEqual([['a', false], ['b', true], ['c', false]]);
    expect(d.quest).toMatchObject({ estimatedHours: 8, skillIds: [55, 93], aiWorkflowAngle: 'ai' });
    expect(d.quest?.criteria).toHaveLength(2);
    expect(typeof d.quest?.steps[0].id).toBe('number');
  });

  it('maps readings and videos (plan order) and counts completion over tickable items', () => {
    const d = toPlanDetail(plan, skills, [quest()], items);
    expect(d.reading[0]).toMatchObject({ title: 'R1', type: 'text', skillName: 'AI agents', urlOk: true, done: false, why: 'r' });
    expect(d.reading[0].video).toBeUndefined();
    expect(d.reading[1]).toMatchObject({ type: 'video', done: true, video: { channel: 'Chan', videoId: 'abcdefghijk', views: 1200, published: '2026-03-01' } });
    expect(d.completion).toEqual({ done: 2, total: 7 });
    expect(d.codingQuest).toBeNull();
  });

  it('adds the coding quest: criteria tickable, examples / constraints / concepts as lists, not counted as ticks', () => {
    const cq = quest({ id: 20, kind: 'coding', title: 'Top-K', summary: null, deliverable: null, language: 'TypeScript', problem: 'p',
                       function_signature: 'f(): void', file_name: 'src/topk.ts', target_lines: 70, estimated_minutes: 90, skill_ids: null });
    const more = [...items, item(20, 'criterion', 0, 'c1', { done_at: '2026-12-07T10:00:00Z' }), item(20, 'criterion', 1, 'c2'),
                  item(20, 'example', 0, 'in', { detail: 'out' }), item(20, 'constraint', 0, 'n <= 10'), item(20, 'concept', 0, 'heap')];
    const d = toPlanDetail(plan, skills, [quest(), cq], more);
    expect(d.codingQuest).toMatchObject({ language: 'TypeScript', fileName: 'src/topk.ts', examples: [{ input: 'in', output: 'out' }],
                                          constraints: ['n <= 10'], concepts: ['heap'] });
    expect(d.codingQuest?.criteria.map((c) => c.done)).toEqual([true, false]);
    expect(d.completion).toEqual({ done: 3, total: 9 });
  });

  it('a plan without quests still renders', () => {
    const d = toPlanDetail(plan, [], [], []);
    expect(d.quest).toBeNull();
    expect(d.completion).toEqual({ done: 0, total: 0 });
  });
});
