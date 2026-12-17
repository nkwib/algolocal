/**
 * 确定性推荐器：从 drill 进度 + 传统统计事件里挑出下一个 drill。
 *
 * PR2 规则（按顺序，命中即返回）：
 *   1. 目标 drill 在 24 小时内被跳过 -> skipped
 *   2. 同样的命名失败模式出现在两个不同的 probe 上 -> 具体诊断（remediation）；
 *      remediation 完成后只看完成之后记录的 probe 结果
 *   3. 可靠的干净通过达到阈值（>=3 次、分布在 >=2 道不同的题）且 stretch 未完成 -> stretch
 *      （stretch 在 24 小时内被跳过 -> skipped）
 *   4. 只有一个 probe 出现该模式 -> 只提示话题（topic）
 *   5. 传统统计达到阈值且通过率低 -> 只提示话题（topic）
 *   6. 有 probe 失败但模式不重复或方向相反 -> 结果混杂（topic）
 *   7. 有进行中的 drill -> 继续（resume，两条 drill 都查，取最近活跃的）
 *   8. 两条 drill 中最近一条已完成 -> 无事可做（none）
 *   9. 没有任何证据 -> baseline 起步
 *
 * 传统统计事件是只读的：这里不写入 practice-attempt-events-v1。
 * 反向失败模式与命名模式是不同方向，永远不会被第 2 条匹配。
 * stretch 的三次干净通过里，probe 相关步骤按步骤整体通过模式
 * （completedMode === 'unassisted'）计，传统统计按 allPassed 事件计。
 */
import { DRILL_CONFIG } from './config';
import {
  budgetStepIdsOf,
  DRILL_CATALOGUE,
  getDrillDefinition,
  getSkillByDrillId,
} from './definitions';
import { hasFailedLabel, latestEligibleOutcome, matchPattern } from './evidence';
import type { DrillProgress } from './types';

export type RecommendationKind =
  | 'remediation'
  | 'stretch'
  | 'topic'
  | 'baseline'
  | 'skipped'
  | 'none';

export type RecommendationReasonKey =
  | 'probes-match'
  | 'stretch-ready'
  | 'one-probe-pattern'
  | 'legacy-topic'
  | 'mixed-pattern'
  | 'no-evidence'
  | 'resume'
  | 'no-drill-needed'
  | 'stretch-completed'
  | 'skipped';

export interface DrillRecommendation {
  kind: RecommendationKind;
  /** skipped/none 之外始终指向 PR1/PR2 目录里的 drill。 */
  drillId: string | null;
  /** 从哪一步开始：第一个还没通过的步骤，全部通过则从头（diagnose）。 */
  startStepId: string | null;
  reasonKey: RecommendationReasonKey;
  evidence: {
    /** 与命名模式精确匹配的 probe 的 problemId。 */
    matchingProbeIds: string[];
    /** 只有单个 probe 匹配时的 problemId（其余情况为 null）。 */
    oneProbeId: string | null;
    attemptedProbeCount: number;
    anyFailureProbeIds: string[];
    legacyCount: number;
    legacyPassed: number;
    nextAllowedAt: number | null;
    /** stretch 证据：无辅助通过的次数与涉及的题数（PR2）。 */
    stretchPasses: number;
    stretchDistinct: number;
  };
}

/** 只依赖旧统计事件里已经存在的字段，避免把聚合当诊断用。 */
export interface LegacyPracticeEvent {
  problemId: string;
  allPassed: boolean;
}

export type ProblemTagLookup = (problemId: string) => string[];

export type ProgressLookup = (drillId: string) => DrillProgress | null;

function legacyCounts(
  events: LegacyPracticeEvent[],
  problemTags: ProblemTagLookup,
  skillTags: string[]
): { count: number; passed: number } {
  const relevant = events.filter((e) => {
    const tags = problemTags(e.problemId);
    return tags.some((tag) => skillTags.includes(tag));
  });
  return {
    count: relevant.length,
    passed: relevant.filter((e) => e.allPassed).length,
  };
}

function legacyCue(count: number, passed: number): boolean {
  if (count < DRILL_CONFIG.legacyMinEvents) return false;
  return passed / count < DRILL_CONFIG.legacyMaxPassRate;
}

function skipActiveOf(progress: DrillProgress | null, nowMs: number): boolean {
  const skippedAt =
    progress?.skippedAt !== null && progress?.skippedAt !== undefined
      ? Date.parse(progress.skippedAt)
      : NaN;
  if (!Number.isFinite(skippedAt)) return false;
  return nowMs - skippedAt < DRILL_CONFIG.skipLockoutHours * 60 * 60 * 1000;
}

function nextAllowedAtOf(progress: DrillProgress | null): number | null {
  const skippedAt =
    progress?.skippedAt !== null && progress?.skippedAt !== undefined
      ? Date.parse(progress.skippedAt)
      : NaN;
  return Number.isFinite(skippedAt)
    ? skippedAt + DRILL_CONFIG.skipLockoutHours * 60 * 60 * 1000
    : null;
}

function hasAttempts(progress: DrillProgress | null): boolean {
  return Boolean(
    progress && Object.values(progress.steps).some((step) => step.attempts.length > 0)
  );
}

/** 目标 drill 的开始步骤：第一个还没整体通过的步骤，全部通过则从头。 */
function startStepOf(
  defId: string,
  progress: DrillProgress | null
): string | null {
  const def = getDrillDefinition(defId);
  if (!def) return null;
  const firstUnpassed =
    progress && def.steps.find((step) => !progress.steps[step.id]?.stepPassedAt);
  return firstUnpassed ? firstUnpassed.id : def.steps[0].id;
}

/** 把两步从 benchmark 抽出来的常量挪进来，省得下面每个返回都写一遍。 */
const STRETCH_MIN_PASSES = 3;
const STRETCH_MIN_DISTINCT = 2;

export function recommendDrill(
  events: LegacyPracticeEvent[],
  problemTags: ProblemTagLookup,
  getProgress: ProgressLookup,
  nowMs: number,
  drillId: string = DRILL_CATALOGUE[0].id
): DrillRecommendation {
  const def = getDrillDefinition(drillId) ?? DRILL_CATALOGUE[0];
  const skill = getSkillByDrillId(def.id);
  const remediationDef =
    DRILL_CATALOGUE.find((d) => d.kind === 'remediation') ?? def;
  const stretchDef = skill?.stretchDrillId
    ? getDrillDefinition(skill.stretchDrillId)
    : null;

  const remedProgress = getProgress(remediationDef.id);
  const stretchProgress = stretchDef ? getProgress(stretchDef.id) : null;

  const probeResults = remediationDef.steps
    .filter((step) => step.probe)
    .map((step) => ({
      stepId: step.id,
      problemId: step.problemId,
      // remediation 完成后，完成之前的 probe 结果不再算证据：
      // 否则粘性的旧失败（之后的通过都是 assisted）会让它永远被重新推荐。
      // 完成之后新的干净失败仍然可以重新触发诊断。
      outcome: remedProgress
        ? latestEligibleOutcome(remedProgress.steps[step.id], remedProgress.completedAt)
        : null,
    }));

  const matching = probeResults.filter(
    (p) => p.outcome !== null && matchPattern(p.outcome, remediationDef.vocabLabels, remediationDef.pattern)
  );
  const attempted = probeResults.filter((p) => p.outcome !== null);
  const anyFailure = attempted.filter(
    (p) => p.outcome !== null && hasFailedLabel(p.outcome, remediationDef.vocabLabels)
  );

  const legacy = skill
    ? legacyCounts(events, problemTags, skill.tags)
    : { count: 0, passed: 0 };

  // stretch 证据：remediation drill 里无辅助完成的步骤 + 传统统计的全对事件。
  // 各算「一次无辅助通过」，题目数按 problemId 去重。
  const unassistedStepIds = remediationDef.steps.filter(
    (step) => remedProgress?.steps[step.id]?.completedMode === 'unassisted'
  );
  const unassistedProblemIds = unassistedStepIds.map((step) => step.problemId);
  const legacyPassedEvents = skill
    ? events.filter(
        (e) =>
          e.allPassed &&
          problemTags(e.problemId).some((tag) => skill.tags.includes(tag))
      )
    : [];
  const stretchPasses = unassistedStepIds.length + legacyPassedEvents.length;
  const stretchDistinct = new Set([
    ...unassistedProblemIds,
    ...legacyPassedEvents.map((e) => e.problemId),
  ]).size;
  const stretchReady = stretchPasses >= STRETCH_MIN_PASSES && stretchDistinct >= STRETCH_MIN_DISTINCT;

  const evidence = {
    matchingProbeIds: matching.map((p) => p.problemId),
    oneProbeId: matching.length === 1 ? matching[0].problemId : null,
    attemptedProbeCount: attempted.length,
    anyFailureProbeIds: anyFailure.map((p) => p.problemId),
    legacyCount: legacy.count,
    legacyPassed: legacy.passed,
    nextAllowedAt: null as number | null,
    stretchPasses,
    stretchDistinct,
  };

  // 1. 跳过优先：跳过意味着「现在不要」，连刚成形的诊断也先按住。
  if (skipActiveOf(remedProgress, nowMs)) {
    return {
      kind: 'skipped',
      drillId: remediationDef.id,
      startStepId: null,
      reasonKey: 'skipped',
      evidence: { ...evidence, nextAllowedAt: nextAllowedAtOf(remedProgress) },
    };
  }

  // 2. 两个不同的 probe 出现同样的命名失败模式，才允许具体诊断。
  if (matching.length >= 2) {
    return {
      kind: 'remediation',
      drillId: remediationDef.id,
      startStepId: startStepOf(remediationDef.id, remedProgress),
      reasonKey: 'probes-match',
      evidence,
    };
  }

  // 3. 可靠的干净通过达到阈值、且 stretch 还没完成 -> stretch（没有具体诊断时优先）。
  // stretch 的跳过只按住 stretch 本身，不挡后面的话题提示。
  if (stretchDef && stretchReady && !stretchProgress?.completedAt) {
    if (skipActiveOf(stretchProgress, nowMs)) {
      return {
        kind: 'skipped',
        drillId: stretchDef.id,
        startStepId: null,
        reasonKey: 'skipped',
        evidence: { ...evidence, nextAllowedAt: nextAllowedAtOf(stretchProgress) },
      };
    }
    return {
      kind: 'stretch',
      drillId: stretchDef.id,
      startStepId: startStepOf(stretchDef.id, stretchProgress),
      reasonKey: 'stretch-ready',
      evidence,
    };
  }

  // 4. 一个 probe 只够提示话题。
  if (matching.length === 1) {
    return {
      kind: 'topic',
      drillId: remediationDef.id,
      startStepId: startStepOf(remediationDef.id, remedProgress),
      reasonKey: 'one-probe-pattern',
      evidence,
    };
  }

  if (legacyCue(legacy.count, legacy.passed)) {
    return {
      kind: 'topic',
      drillId: remediationDef.id,
      startStepId: startStepOf(remediationDef.id, remedProgress),
      reasonKey: 'legacy-topic',
      evidence,
    };
  }

  if (anyFailure.length > 0) {
    return {
      kind: 'topic',
      drillId: remediationDef.id,
      startStepId: startStepOf(remediationDef.id, remedProgress),
      reasonKey: 'mixed-pattern',
      evidence,
    };
  }

  // 7. 进行中的 drill：两条都看，最近活跃的优先。
  const inProgress = [remedProgress, stretchProgress].filter(
    (p): p is DrillProgress =>
      Boolean(p && !p.completedAt && hasAttempts(p))
  );
  if (inProgress.length > 0) {
    const target = inProgress.reduce((a, b) =>
      Date.parse(b.updatedAt) > Date.parse(a.updatedAt) ? b : a
    );
    return {
      kind: 'none',
      drillId: target.drillId,
      startStepId: target.currentStepId,
      reasonKey: 'resume',
      evidence,
    };
  }

  // 8. 已完成：stretch 是更高的里程碑，先报它；否则报 remediation 的事后状态。
  if (stretchProgress?.completedAt) {
    return {
      kind: 'none',
      drillId: null,
      startStepId: null,
      reasonKey: 'stretch-completed',
      evidence,
    };
  }
  if (remedProgress?.completedAt) {
    return {
      kind: 'none',
      drillId: null,
      startStepId: null,
      reasonKey: 'no-drill-needed',
      evidence,
    };
  }

  // 9. 一无所知：从诊断 probe 起步。
  return {
    kind: 'baseline',
    drillId: remediationDef.id,
    startStepId: startStepOf(remediationDef.id, remedProgress),
    reasonKey: 'no-evidence',
    evidence,
  };
}

export { budgetStepIdsOf };
