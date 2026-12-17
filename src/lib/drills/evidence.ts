/**
 * 从 drill 进度里提炼证据。
 *
 * 计数单位是「probe」（一道带诊断 label 的 curated 题），不是尝试次数：
 * 在同一道 probe 上反复改代码，无论多少次，都只是一个证据点。
 * 每个 probe 只取最近的 eligible 结果：assisted 的尝试不算数，
 * 所以「先看提示再通过」既不能伪造通过，也不能顶掉干净的失败记录。
 */
import type { DrillAttempt, DrillStepState } from './types';

export interface ProbeResult {
  stepId: string;
  problemId: string;
  outcome: Record<string, boolean> | null;
}

/**
 * 一个 probe 最近的 eligible 结果：assisted === false 的尝试里 ts 最大的那一条。
 * 没有任何 unassisted 尝试时返回 null（该 probe 不计入证据）。
 * 给了 afterTs 时只看严格晚于它的尝试（drill 完成之后，旧证据已经被这次完成回应过了）。
 */
export function latestEligibleOutcome(
  step: DrillStepState | undefined,
  afterTs: string | null = null
): Record<string, boolean> | null {
  if (!step || step.attempts.length === 0) return null;
  const afterMs = afterTs ? Date.parse(afterTs) : NaN;
  const eligible: DrillAttempt[] = step.attempts.filter(
    (a) => a.assisted === false && (!Number.isFinite(afterMs) || Date.parse(a.ts) > afterMs)
  );
  if (eligible.length === 0) return null;
  const latest = eligible.reduce((a, b) => (a.ts >= b.ts ? a : b));
  return latest.outcomes;
}

function sameSet(a: string[], b: string[]): boolean {
  return a.slice().sort().join('\u0000') === b.slice().sort().join('\u0000');
}

/**
 * 结果是否精确等于命名失败模式。
 * 方向敏感：pattern 里 passed 和 failed 的集合都必须完全对上，
 * 反向失败模式（passed 与 failed 对调）不算同一个诊断。
 * 缺 label 的结果也不可能匹配（undefined 既不算 passed 也不算 failed）。
 */
export function matchPattern(
  outcome: Record<string, boolean>,
  vocabLabels: string[],
  pattern: { failed: string[]; passed: string[] }
): boolean {
  const passed = vocabLabels.filter((label) => outcome[label] === true);
  const failed = vocabLabels.filter((label) => outcome[label] === false);
  return sameSet(passed, pattern.passed) && sameSet(failed, pattern.failed);
}

export function hasFailedLabel(outcome: Record<string, boolean>, vocabLabels: string[]): boolean {
  return vocabLabels.some((label) => outcome[label] === false);
}
