/**
 * 题型强度的单元测试。
 *
 * 这个模型的价值在于「诚实」：没证据就是先验，证据老了就衰减，
 * 带辅助的通过不能和干净通过算一样多。这些都钉在这里。
 */
import { computePatternMastery } from '../../src/lib/mastery/model';
import type { PracticeAttemptEvent } from '../../src/lib/practiceStats';

const DAY = 24 * 60 * 60 * 1000;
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
    ...extra,
  };
}

function cleanPasses(count: number, problemId = 'a1'): PracticeAttemptEvent[] {
  return Array.from({ length: count }, () => ev(problemId, 0, true));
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
    const twenty = computePatternMastery(cleanPasses(20), problems, { nowMs: BASE });
    expect(twenty[0].mastered).toBe(false); // 23/28 ≈ 0.82，仍低于 0.85

    const thirty = computePatternMastery(cleanPasses(30), problems, { nowMs: BASE });
    expect(thirty[0].mastered).toBe(true); // 33/38 ≈ 0.868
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
    const events = [...cleanPasses(5), ev('a1', 0, false)];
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
    const clean = computePatternMastery(cleanPasses(1), problems, { nowMs: BASE })[0];

    expect(assisted.pRecall).toBeLessThan(clean.pRecall);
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
});
