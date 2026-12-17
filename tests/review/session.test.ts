/**
 * 训练编排的单元测试。
 *
 * 规则全部确定性：同一批事件 + 同一时刻，永远给出同一个「新 + 旧 + 变体」。
 */
import { buildSessionPlan } from '../../src/lib/review/session';
import type { PracticeAttemptEvent } from '../../src/lib/practiceStats';
import type { ReviewProblemLite } from '../../src/lib/review/queue';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-17T12:00:00.000Z');

const problems: ReviewProblemLite[] = [
  { id: 'a1', title: { en: 'A1', zh: 'A1' }, difficulty: 'Easy', tags: ['array'] },
  { id: 'a2', title: { en: 'A2', zh: 'A2' }, difficulty: 'Medium', tags: ['array'] },
  { id: 'a3', title: { en: 'A3', zh: 'A3' }, difficulty: 'Hard', tags: ['array'] },
  { id: 'g1', title: { en: 'G1', zh: 'G1' }, difficulty: 'Medium', tags: ['graph'] },
  { id: 'g2', title: { en: 'G2', zh: 'G2' }, difficulty: 'Easy', tags: ['graph'] },
  { id: 'd1', title: { en: 'D1', zh: 'D1' }, difficulty: 'Hard', tags: ['dynamic-programming'] },
];

let seq = 0;
function ev(problemId: string, offsetMs: number, allPassed: boolean): PracticeAttemptEvent {
  seq += 1;
  return {
    id: `s${seq}`,
    ts: new Date(NOW - offsetMs).toISOString(),
    problemId,
    language: 'javascript',
    totalTests: 4,
    passedTests: allPassed ? 4 : 1,
    allPassed,
  };
}

describe('buildSessionPlan', () => {
  test('全新环境：给最简单的未做题，复习和变体为空', () => {
    const plan = buildSessionPlan([], problems, { nowMs: NOW });
    // 所有 tag 都是 0 次尝试，按字母序取 array，再按难度取 a1
    expect(plan.newProblem).toEqual({ problemId: 'a1', tag: 'array' });
    expect(plan.review).toBeNull();
    expect(plan.variant).toBeNull();
  });

  test('有到期题型时：复习取队列第一条，变体取同 tag 另一道做过的题', () => {
    const events = [ev('a1', 10 * DAY, true), ev('a2', 9 * DAY, true)];
    const plan = buildSessionPlan(events, problems, { nowMs: NOW });
    // 载体是「最久没碰过」的 a1（10 天前）；变体从做过且不同的里挑 a2
    expect(plan.review).toEqual({ problemId: 'a1', tag: 'array' });
    expect(plan.variant).toEqual({ problemId: 'a2', tag: 'array' });
  });

  test('同 tag 没有别的做过的题时，变体退回未做过的同 tag 题', () => {
    const events = [ev('g1', 10 * DAY, true)];
    const plan = buildSessionPlan(events, problems, { nowMs: NOW });
    expect(plan.review).toEqual({ problemId: 'g1', tag: 'graph' });
    expect(plan.variant).toEqual({ problemId: 'g2', tag: 'graph' });
  });

  test('同 tag 只有一道题时没有变体', () => {
    const events = [ev('d1', 10 * DAY, true)];
    const plan = buildSessionPlan(events, problems, { nowMs: NOW });
    expect(plan.review).toEqual({ problemId: 'd1', tag: 'dynamic-programming' });
    expect(plan.variant).toBeNull();
  });

  test('新题挑尝试次数最少的 tag', () => {
    const events = [
      ev('a1', DAY, true),
      ev('a2', DAY, true),
      ev('g1', DAY, true),
    ];
    const plan = buildSessionPlan(events, problems, { nowMs: NOW });
    // array 2 次、graph 1 次、DP 0 次：优先 DP
    expect(plan.newProblem).toEqual({ problemId: 'd1', tag: 'dynamic-programming' });
  });

  test('excludeTags 生效', () => {
    const plan = buildSessionPlan([], problems, { nowMs: NOW, excludeTags: ['array'] });
    expect(plan.newProblem?.problemId).not.toBe('a1');
    expect(plan.newProblem?.tag).not.toBe('array');
  });

  test('全部做过时没有新题，但复习照常', () => {
    const events = ['a1', 'a2', 'a3', 'g1', 'g2', 'd1'].map((id) => ev(id, 20 * DAY, true));
    const plan = buildSessionPlan(events, problems, { nowMs: NOW });
    expect(plan.newProblem).toBeNull();
    expect(plan.review).not.toBeNull();
  });

  test('同一输入永远同一结果', () => {
    const events = [ev('a1', 10 * DAY, true), ev('g2', 4 * DAY, false)];
    expect(buildSessionPlan(events, problems, { nowMs: NOW })).toEqual(
      buildSessionPlan(events, problems, { nowMs: NOW })
    );
  });
});
