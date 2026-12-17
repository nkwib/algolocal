/**
 * 复习队列 v0 的单元测试。
 *
 * 全部用注入的 nowMs，不碰真实时钟和 localStorage：排序和到期规则必须是确定性的，
 * 否则 stats 页上「该复习什么」会随刷新顺序漂移。
 */
import {
  buildReviewQueue,
  nextReviewAtMs,
  type ReviewProblemLite,
} from '../../src/lib/review/queue';
import type { PracticeAttemptEvent } from '../../src/lib/practiceStats';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-17T12:00:00.000Z');

const problems: ReviewProblemLite[] = [
  { id: 'p-array-1', title: { en: 'Array One', zh: '数组一' }, difficulty: 'Easy', tags: ['array'] },
  { id: 'p-array-2', title: { en: 'Array Two', zh: '数组二' }, difficulty: 'Medium', tags: ['array', 'two-pointers'] },
  { id: 'p-dp-1', title: { en: 'DP One', zh: 'DP 一' }, difficulty: 'Hard', tags: ['dynamic-programming'] },
  { id: 'p-graph-1', title: { en: 'Graph One', zh: '图一' }, difficulty: 'Medium', tags: ['graph'] },
];

let seq = 0;
function attempt(problemId: string, tsMs: number, allPassed: boolean): PracticeAttemptEvent {
  seq += 1;
  return {
    id: `e${seq}`,
    ts: new Date(tsMs).toISOString(),
    problemId,
    language: 'typescript',
    totalTests: 4,
    passedTests: allPassed ? 4 : 2,
    allPassed,
    totalExecutionTimeMs: 12,
  };
}

describe('buildReviewQueue', () => {
  test('没有尝试记录时为空', () => {
    expect(buildReviewQueue([], problems, { nowMs: NOW })).toEqual([]);
  });

  test('最近一次全过：7 天内不到期，7 天后到期', () => {
    const fresh = [attempt('p-array-1', NOW - 6 * DAY, true)];
    expect(buildReviewQueue(fresh, problems, { nowMs: NOW })).toEqual([]);

    const stale = [attempt('p-array-1', NOW - 8 * DAY, true)];
    const queue = buildReviewQueue(stale, problems, { nowMs: NOW });
    expect(queue).toHaveLength(1);
    expect(queue[0]).toMatchObject({
      tag: 'array',
      problemId: 'p-array-1',
      lastAttemptPassed: true,
      overdueDays: 1,
      attempts: 1,
      distinctProblems: 1,
    });
  });

  test('最近一次没过：3 天后到期，且到期更早', () => {
    const events = [attempt('p-dp-1', NOW - 4 * DAY, false)];
    const queue = buildReviewQueue(events, problems, { nowMs: NOW });
    expect(queue).toHaveLength(1);
    expect(queue[0]).toMatchObject({ tag: 'dynamic-programming', lastAttemptPassed: false, overdueDays: 1 });
  });

  test('同一 tag 只出一条，载体题选最久没碰过的题', () => {
    const events = [
      attempt('p-array-1', NOW - 20 * DAY, true),
      attempt('p-array-2', NOW - 9 * DAY, true),
    ];
    const queue = buildReviewQueue(events, problems, { nowMs: NOW });
    const arrayItem = queue.find((item) => item.tag === 'array');
    expect(arrayItem).toBeDefined();
    expect(arrayItem!.problemId).toBe('p-array-1');
    expect(arrayItem!.distinctProblems).toBe(2);
    expect(arrayItem!.attempts).toBe(2);
  });

  test('同一道题带着多个到期 tag 时只出一行', () => {
    const events = [attempt('p-array-2', NOW - 10 * DAY, true)];
    const queue = buildReviewQueue(events, problems, { nowMs: NOW });
    expect(queue).toHaveLength(1);
    expect(queue[0].problemId).toBe('p-array-2');
    expect([...queue[0].tags].sort()).toEqual(['array', 'two-pointers']);
  });

  test('不同 tag 的载体不同则各出一行', () => {
    const events = [
      attempt('p-array-1', NOW - 10 * DAY, true),
      attempt('p-dp-1', NOW - 10 * DAY, true),
    ];
    const queue = buildReviewQueue(events, problems, { nowMs: NOW });
    expect(queue.map((item) => item.problemId).sort()).toEqual(['p-array-1', 'p-dp-1']);
  });

  test('以该 tag 内最近一次事件判断过没过', () => {
    const events = [
      attempt('p-graph-1', NOW - 10 * DAY, true),
      attempt('p-graph-1', NOW - 2 * DAY, false),
    ];
    // 最近一次（2 天前）失败：失败间隔 3 天，还没到期
    expect(buildReviewQueue(events, problems, { nowMs: NOW })).toEqual([]);

    const queue = buildReviewQueue(events, problems, { nowMs: NOW + 2 * DAY });
    expect(queue[0]).toMatchObject({ tag: 'graph', lastAttemptPassed: false });
  });

  test('排序：逾期久的在前，同逾期失败优先，再按 tag 名', () => {
    const events = [
      attempt('p-array-1', NOW - 9 * DAY, true), // 逾期 2 天，通过
      attempt('p-graph-1', NOW - 5 * DAY, false), // 逾期 2 天，失败
      attempt('p-dp-1', NOW - 20 * DAY, true), // 逾期 13 天
    ];
    const queue = buildReviewQueue(events, problems, { nowMs: NOW, maxItems: 10 });
    expect(queue.map((item) => item.tag)).toEqual(['dynamic-programming', 'graph', 'array']);
  });

  test('maxItems 截断', () => {
    const events = [
      attempt('p-array-1', NOW - 30 * DAY, true),
      attempt('p-dp-1', NOW - 30 * DAY, true),
      attempt('p-graph-1', NOW - 30 * DAY, true),
    ];
    expect(buildReviewQueue(events, problems, { nowMs: NOW, maxItems: 2 })).toHaveLength(2);
    expect(buildReviewQueue(events, problems, { nowMs: NOW, maxItems: 0 })).toEqual([]);
  });

  test('忽略未知题目、坏时间戳和未来事件', () => {
    const bad: PracticeAttemptEvent[] = [
      attempt('missing-problem', NOW - 30 * DAY, true),
      { ...attempt('p-array-1', NOW - 30 * DAY, true), ts: 'not-a-date' },
      attempt('p-array-1', NOW + 5 * DAY, true),
    ];
    expect(buildReviewQueue(bad, problems, { nowMs: NOW })).toEqual([]);
  });

  test('自定义间隔生效', () => {
    const events = [attempt('p-array-1', NOW - 2 * DAY, true)];
    expect(
      buildReviewQueue(events, problems, { nowMs: NOW, cleanIntervalDays: 1 })
    ).toHaveLength(1);
  });
});

describe('nextReviewAtMs', () => {
  test('没有任何记录时为 null', () => {
    expect(nextReviewAtMs([], problems, { nowMs: NOW })).toBeNull();
  });

  test('返回最早的到期时间', () => {
    const events = [
      attempt('p-array-1', NOW - 1 * DAY, true), // 6 天后到期
      attempt('p-dp-1', NOW - 1 * DAY, false), // 2 天后到期
    ];
    expect(nextReviewAtMs(events, problems, { nowMs: NOW })).toBe(NOW + 2 * DAY);
  });

  test('已经到期时不会返回过去时间', () => {
    const events = [attempt('p-array-1', NOW - 30 * DAY, true)];
    expect(nextReviewAtMs(events, problems, { nowMs: NOW })).toBe(NOW);
  });
});
