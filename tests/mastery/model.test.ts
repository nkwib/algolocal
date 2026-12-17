/**
 * 题型强度的单元测试。
 *
 * 这个模型的价值在于「诚实」：没证据就是先验，证据老了就衰减，
 * 带辅助的通过不能和干净通过算一样多。这些都钉在这里。
 */
import { computePatternMastery } from '../../src/lib/mastery/model';
import type { PracticeAttemptEvent } from '../../src/lib/practiceStats';

const DAY = 24 * 60 * 60 * 1000;
/** 同一题间隔 >= 30 分钟才是新的一次练习 */
const SESSION = 30 * 60 * 1000;
const BASE = Date.parse('2026-12-01T10:00:00.000Z');

const problems = [
  { id: 'a1', tags: ['array'] },
  { id: 'a2', tags: ['array', 'two-pointers'] },
  { id: 'd1', tags: ['dynamic-programming'] },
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
    id: `m${seq}`,
    ts: new Date(BASE + offsetMs).toISOString(),
    problemId,
    language: 'javascript',
    totalTests: 4,
    passedTests: allPassed ? 4 : 1,
    allPassed,
    traceOpened: false,
    aiUsed: false,
    solutionViewed: false,
    ...extra,
  };
}

/** count 次独立练习（每次间隔正好一个练习窗口） */
function cleanPasses(count: number, problemId = 'a1', startMs = 0): PracticeAttemptEvent[] {
  return Array.from({ length: count }, (_, index) => ev(problemId, startMs + index * SESSION, true));
}

describe('computePatternMastery', () => {
  test('没有事件时没有题型', () => {
    expect(computePatternMastery([], problems, { nowMs: BASE })).toEqual([]);
  });

  test('一次干净通过也只是略高于先验', () => {
    const [array] = computePatternMastery(cleanPasses(1), problems, { nowMs: BASE });
    // alpha = 3+1, beta = 5+0 -> 4/9
    expect(array.pRecall).toBeCloseTo(4 / 9, 5);
    expect(array.evidence).toBeCloseTo(1, 5);
    expect(array.mastered).toBe(false);
  });

  test('持续干净通过才能到掌握线', () => {
    // 练习之间有少量衰减，所以略低于不衰减时的 23/28 与 33/38
    const twenty = computePatternMastery(cleanPasses(20), problems, { nowMs: BASE });
    expect(twenty[0].mastered).toBe(false); // ≈ 0.82，仍低于 0.85

    const thirty = computePatternMastery(cleanPasses(30), problems, { nowMs: BASE });
    expect(thirty[0].mastered).toBe(true); // ≈ 0.865
  });

  test('时间衰减把状态拉回先验', () => {
    const events = cleanPasses(30);
    const fresh = computePatternMastery(events, problems, { nowMs: BASE })[0];
    const stale = computePatternMastery(events, problems, { nowMs: BASE + 60 * DAY })[0];
    expect(stale.pRecall).toBeLessThan(fresh.pRecall);
    expect(fresh.pRecall - stale.pRecall).toBeGreaterThan(0.2);
    expect(stale.mastered).toBe(false);
  });

  test('失败拉低强度', () => {
    const events = [...cleanPasses(5), ev('a1', 5 * SESSION, false)];
    const [array] = computePatternMastery(events, problems, { nowMs: BASE });
    const cleanOnly = computePatternMastery(cleanPasses(5), problems, { nowMs: BASE })[0];
    expect(array.pRecall).toBeLessThan(cleanOnly.pRecall);
  });

  test('带辅助的通过权重低于干净通过，旧事件按有辅助算', () => {
    const assisted = computePatternMastery(
      [ev('a1', 0, true, { traceOpened: true })],
      problems,
      { nowMs: BASE }
    )[0];
    const legacy = computePatternMastery(
      [{ ...ev('a1', 0, true), traceOpened: undefined, aiUsed: undefined }],
      problems,
      { nowMs: BASE }
    )[0];
    const peeked = computePatternMastery(
      [ev('a1', 0, true, { solutionViewed: true })],
      problems,
      { nowMs: BASE }
    )[0];
    const clean = computePatternMastery(cleanPasses(1), problems, { nowMs: BASE })[0];

    expect(assisted.pRecall).toBeLessThan(clean.pRecall);
    expect(peeked.pRecall).toBeCloseTo(assisted.pRecall, 10);
    expect(legacy.pRecall).toBeCloseTo(assisted.pRecall, 10);
    expect(assisted.evidence).toBeCloseTo(0.5, 5);
  });

  test('一道题的多个 tag 各自更新', () => {
    const result = computePatternMastery([ev('a2', 0, true)], problems, { nowMs: BASE });
    expect(result.map((item) => item.tag).sort()).toEqual(['array', 'two-pointers']);
  });

  test('未知题目被忽略，坏时间戳被跳过', () => {
    const events: PracticeAttemptEvent[] = [
      ev('missing', 0, true),
      { ...ev('a1', 0, true), ts: 'nope' },
      ev('a1', 1000, true),
    ];
    const result = computePatternMastery(events, problems, { nowMs: BASE + 1000 });
    expect(result).toHaveLength(1);
    expect(result[0].evidence).toBeCloseTo(1, 5);
  });

  test('事件顺序不影响结果', () => {
    const events = [...cleanPasses(3), ev('a1', DAY, false), ev('d1', 2 * DAY, true)];
    const forward = computePatternMastery(events, problems, { nowMs: BASE + 3 * DAY });
    const reversed = computePatternMastery([...events].reverse(), problems, { nowMs: BASE + 3 * DAY });
    expect(reversed).toEqual(forward);
  });

  test('排序：强度高的在前，同强度按证据量', () => {
    const events = [...cleanPasses(10, 'd1'), ...cleanPasses(2, 'a1')];
    const result = computePatternMastery(events, problems, { nowMs: BASE });
    expect(result[0].tag).toBe('dynamic-programming');
  });

  test('一次练习里连点 30 次运行只算一次观测', () => {
    const spam = Array.from({ length: 30 }, (_, index) => ev('a1', index * 2000, true));
    const [array] = computePatternMastery(spam, problems, { nowMs: BASE + 60 * 1000 });
    const once = computePatternMastery(cleanPasses(1), problems, { nowMs: BASE + 60 * 1000 })[0];
    expect(array.evidence).toBeCloseTo(once.evidence, 10);
    expect(array.pRecall).toBeCloseTo(once.pRecall, 10);
    expect(array.mastered).toBe(false);
  });

  test('一次练习只看第一次运行：先失败后调通算失败', () => {
    const debugged = [ev('a1', 0, false), ev('a1', 60 * 1000, true)];
    const [array] = computePatternMastery(debugged, problems, { nowMs: BASE });
    expect(array.pRecall).toBeCloseTo(3 / 9, 5);
  });

  test('一次练习里 6 次失败的调试运行，半衰期只减半一次', () => {
    const later = 7 * DAY;
    // 两次练习之间隔 4 天，后面那次是干净通过：H 会先按失败减半、再按间隔加长
    const withSession = (fails: number) => [
      ev('a1', 0, true),
      ...Array.from({ length: fails }, (_, index) => ev('a1', DAY + index * 30 * 1000, false)),
      ev('a1', 5 * DAY, true),
    ];
    const six = computePatternMastery(withSession(6), problems, { nowMs: later })[0];
    const one = computePatternMastery(withSession(1), problems, { nowMs: later })[0];
    expect(six.pRecall).toBeCloseTo(one.pRecall, 10);
    expect(six.evidence).toBeCloseTo(one.evidence, 10);
  });

  test('间隔 >= 30 分钟的同一题算新的一次练习', () => {
    const two = computePatternMastery(
      [ev('a1', 0, true), ev('a1', SESSION, true)],
      problems,
      { nowMs: BASE }
    )[0];
    expect(two.evidence).toBeGreaterThan(1.9);
  });
});
