/**
 * 题目页上辅助（提示 / 参考解法 / AI 帮助）锁定规则的纯函数版本。
 *
 * UI 只调用这些判定；判定本身得先被测试锁死：
 * 第一次尝试之前一切辅助都不可用，第一次尝试必然 unassisted。
 */

import { aidsLocked, firstAttemptUnassisted } from '../../src/lib/drills/gating';
import type { DrillStepState } from '../../src/lib/drills/types';

function stepWith(attempts: Array<{ assisted: boolean }>): DrillStepState {
  return {
    attempts: attempts.map((a, i) => ({
      ts: new Date(Date.parse('2026-12-17T10:00:00Z') + i * 60_000).toISOString(),
      stepId: 'diagnose',
      codeHash: `hash-${i}`,
      passedCases: 2,
      totalCases: 4,
      allPassed: false,
      outcomes: { reachable: true, shortest: false },
      assisted: a.assisted,
    })),
    aidRevealed: attempts.some((a) => a.assisted),
    hintsRevealed: 0,
    ordinaryPassedAt: null,
    stepPassedAt: null,
    completedMode: null,
    budget: { last: null, passedAt: null },
  };
}

describe('drill aid gating', () => {
  it('the solution stays locked before the first recorded attempt', () => {
    expect(aidsLocked(stepWith([]))).toBe(true);
    // 曝光标记本身不能解锁：没有尝试就没有解锁
    expect(aidsLocked({ ...stepWith([]), aidRevealed: true })).toBe(true);
    expect(aidsLocked(stepWith([{ assisted: false }]))).toBe(false);
    expect(aidsLocked(undefined)).toBe(true);
  });

  it('names the recorded first attempt as unassisted even after later assisted attempts', () => {
    const step = stepWith([{ assisted: false }, { assisted: true }]);
    expect(firstAttemptUnassisted(step)).toBe(true);
    expect(step.attempts[1].assisted).toBe(true); // 曝光后的尝试不冒充干净
    expect(firstAttemptUnassisted(stepWith([]))).toBe(false);
  });
});
