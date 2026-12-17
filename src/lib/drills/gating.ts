/**
 * 辅助（提示 / 参考解法 / AI 帮助）的锁定规则。
 *
 * 规则只有一条：这一步还没有任何已记录的尝试之前，
 * 所有辅助一律不可用（无论 aidRevealed 是什么）。
 * 于是每次进入一个新步骤，第一次尝试在结构上必然是 unassisted。
 * 曝光是粘性的（见 store.revealAid / recordHint），
 * 所以之后任何一次通过都不会被记成 unassisted。
 */
import type { DrillStepState } from './types';

export function aidsLocked(step: DrillStepState | undefined | null): boolean {
  return !step || step.attempts.length === 0;
}

/** 一次失败后用于结果文案：第一次尝试永远是没有辅助的。 */
export function firstAttemptUnassisted(step: DrillStepState | undefined | null): boolean {
  return Boolean(step && step.attempts.length > 0 && step.attempts[0].assisted === false);
}

/** 把带 label 的用例结果展开成列表，供结果区展示。 */
export function describeOutcome(outcomes: Record<string, boolean>): Array<{ label: string; passed: boolean }> {
  return Object.entries(outcomes).map(([label, passed]) => ({ label, passed }));
}
