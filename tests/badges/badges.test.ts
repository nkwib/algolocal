/**
 * 徽章的单元测试。
 *
 * 每个徽章都要有「差一点不给」的反例：徽章一旦能靠凑数量刷出来，
 * 就失去了认证的意义。
 */
import { computeBadges, type BadgeId, type BadgeProblemLite } from '../../src/lib/badges';
import type { PracticeAttemptEvent } from '../../src/lib/practiceStats';

const DAY = 24 * 60 * 60 * 1000;
const BASE = Date.parse('2026-12-01T10:00:00.000Z');

const problems: BadgeProblemLite[] = [
  { id: 'a1', tags: ['array'] },
  { id: 'a2', tags: ['array', 'two-pointers'] },
  { id: 'a3', tags: ['array'] },
  { id: 'h1', tags: ['hash-table'] },
  { id: 'g1', tags: ['graph'] },
  { id: 'g2', tags: ['graph', 'shortest-path'] },
  { id: 'd1', tags: ['dynamic-programming'] },
  { id: 'd2', tags: ['dynamic-programming'] },
  { id: 's1', tags: ['string'] },
];

let seq = 0;
function ev(
  problemId: string,
  offsetMs: number,
  allPassed: boolean,
  extra: Partial<PracticeAttemptEvent> = {}
): PracticeAttemptEvent {
  seq += 1;
  return {
    id: `e${seq}`,
    ts: new Date(BASE + offsetMs).toISOString(),
    problemId,
    language: 'javascript',
    totalTests: 4,
    passedTests: allPassed ? 4 : 1,
    allPassed,
    ...extra,
  };
}

function byId(events: PracticeAttemptEvent[]): Record<BadgeId, ReturnType<typeof computeBadges>[number]> {
  const badges = computeBadges(events, problems);
  return Object.fromEntries(badges.map((badge) => [badge.id, badge])) as any;
}

describe('computeBadges', () => {
  test('没有事件时全部未获得', () => {
    const badges = computeBadges([], problems);
    expect(badges).toHaveLength(6);
    expect(badges.every((badge) => !badge.earned && badge.progress === 0)).toBe(true);
  });

  test('cold-clear：第一次尝试就通过才算', () => {
    const lucky = byId([ev('a1', 0, true)]);
    expect(lucky['cold-clear']).toMatchObject({ earned: true, progress: 1, target: 1 });

    const gritty = byId([ev('a1', 0, false), ev('a1', 1000, true)]);
    expect(gritty['cold-clear'].earned).toBe(false);
  });

  test('no-lifeline：只认明确记录「没用过轨迹和 AI」的新事件', () => {
    const clean = byId([ev('a1', 0, true, { traceOpened: false, aiUsed: false })]);
    expect(clean['no-lifeline'].earned).toBe(true);

    const traced = byId([ev('a1', 0, true, { traceOpened: true, aiUsed: false })]);
    expect(traced['no-lifeline'].earned).toBe(false);

    const ai = byId([ev('a1', 0, true, { traceOpened: false, aiUsed: true })]);
    expect(ai['no-lifeline'].earned).toBe(false);

    // 旧事件没有这些字段：按未知处理，不白送
    const legacy = byId([ev('a1', 0, true)]);
    expect(legacy['no-lifeline'].earned).toBe(false);
  });

  test('comeback：三次失败且最后一次失败 48 小时后再通过', () => {
    const earned = byId([
      ev('a1', 0, false),
      ev('a1', 1000, false),
      ev('a1', 2000, false),
      ev('a1', 2000 + 48 * 60 * 60 * 1000, true),
    ]);
    expect(earned.comeback).toMatchObject({ earned: true, progress: 3, target: 3 });

    const tooSoon = byId([
      ev('a1', 0, false),
      ev('a1', 1000, false),
      ev('a1', 2000, false),
      ev('a1', 2000 + 47 * 60 * 60 * 1000, true),
    ]);
    expect(tooSoon.comeback.earned).toBe(false);
    expect(tooSoon.comeback.progress).toBe(3);

    const tooFewFails = byId([
      ev('a1', 0, false),
      ev('a1', 1000, false),
      ev('a1', 1000 + 48 * 60 * 60 * 1000, true),
    ]);
    expect(tooFewFails.comeback.earned).toBe(false);
    expect(tooFewFails.comeback.progress).toBe(2);
  });

  test('breadth：通过过的题覆盖 5 个不同 tag 才拿到', () => {
    const four = byId([
      ev('a1', 0, true), ev('h1', 1000, true), ev('g1', 2000, true), ev('d1', 3000, true),
    ]);
    expect(four.breadth).toMatchObject({ earned: false, progress: 4, target: 5 });

    const five = byId([
      ev('a1', 0, true), ev('h1', 1000, true), ev('g1', 2000, true), ev('d1', 3000, true),
      ev('s1', 4000, true),
    ]);
    expect(five.breadth.earned).toBe(true);
  });

  test('deep-core：DP 与图里通过 4 道不同的题，重复通过不算新的', () => {
    const repeated = byId([
      ev('d1', 0, true), ev('d1', 1000, true), ev('d2', 2000, true), ev('g1', 3000, true),
    ]);
    expect(repeated['deep-core']).toMatchObject({ earned: false, progress: 3 });

    const four = byId([
      ev('d1', 0, true), ev('d2', 1000, true), ev('g1', 2000, true), ev('g2', 3000, true),
    ]);
    expect(four['deep-core'].earned).toBe(true);
  });

  test('interleaved-day：同一天通过两个不同 tag 才算', () => {
    const sameTag = byId([ev('a1', 0, true), ev('a3', 1000, true)]);
    expect(sameTag['interleaved-day'].earned).toBe(false);

    const diffTags = byId([ev('a1', 0, true), ev('g1', 1000, true)]);
    expect(diffTags['interleaved-day'].earned).toBe(true);

    const diffDays = byId([ev('a1', 0, true), ev('g1', DAY + 1000, true)]);
    expect(diffDays['interleaved-day'].earned).toBe(false);
  });

  test('事件顺序不影响结果', () => {
    const events = [
      ev('a1', 0, false),
      ev('a1', 1000, false),
      ev('d1', 2000, true),
      ev('a1', 3000, false),
      ev('a1', 3000 + 48 * 60 * 60 * 1000, true, { traceOpened: false, aiUsed: false }),
      ev('g1', 4000, true),
    ];
    const forward = computeBadges(events, problems);
    const reversed = computeBadges([...events].reverse(), problems);
    expect(reversed).toEqual(forward);
  });

  test('坏数据被跳过：解析不了的时间戳、未知题目不影响别的徽章', () => {
    const broken: PracticeAttemptEvent = {
      ...ev('a1', 0, true),
      ts: 'not-a-date',
    };
    const unknown = ev('missing', 1000, true);
    const badges = byId([broken, unknown, ev('a1', 2000, true, { traceOpened: false, aiUsed: false })]);
    expect(badges['cold-clear'].earned).toBe(true);
    expect(badges['no-lifeline'].earned).toBe(true);
    // 未知题目的 tag 不参与广度统计
    expect(badges.breadth.progress).toBe(1);
  });
});
