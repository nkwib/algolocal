/**
 * 自适应练习的本地进度存储。
 *
 * 和算法练习的 practice-attempt-events-v1 完全独立：
 * drill 的尝试、辅助曝光、预算结果和进度全部放在这一个 key 里，
 * 普通练习的统计读写不做任何改动。
 *
 * PR2 起步骤完成有两个条件：普通测试全部通过（ordinaryPassedAt），
 * 以及 judge 步骤的确定性预算通过（budget.passedAt）。
 * PR1 的历史记录没有这两个新字段，加载时把 stepPassedAt 回填给
 * ordinaryPassedAt，旧数据不用迁移就能继续读。
 */
import { DRILL_CONFIG } from './config';
import {
  DrillAttempt,
  DrillBudgetResult,
  DrillProgress,
  DrillProgressStore,
  DrillStepState,
} from './types';

export const DRILL_STORAGE_KEY = 'drill-progress-v1';
export const DRILL_PROGRESS_UPDATED_EVENT = 'drill-progress-updated';

export function emptyStepState(): DrillStepState {
  return {
    attempts: [],
    aidRevealed: false,
    hintsRevealed: 0,
    ordinaryPassedAt: null,
    stepPassedAt: null,
    completedMode: null,
    budget: { last: null, passedAt: null },
  };
}

export function emptyDrillProgress(drillId: string, stepIds: string[]): DrillProgress {
  const steps: Record<string, DrillStepState> = {};
  for (const id of stepIds) steps[id] = emptyStepState();
  return {
    drillId,
    revision: 1,
    currentStepId: stepIds[0] ?? '',
    startedAt: null,
    updatedAt: new Date().toISOString(),
    steps,
    skippedAt: null,
    completedAt: null,
  };
}

function dispatchUpdate(drillId: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(DRILL_PROGRESS_UPDATED_EVENT, { detail: drillId }));
  } catch {
    // 更老的环境没有 CustomEvent：普通事件也一样能让监听方刷新
    window.dispatchEvent(new Event(DRILL_PROGRESS_UPDATED_EVENT));
  }
}

export function loadDrillStore(): DrillProgressStore {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(DRILL_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function saveDrillStore(store: DrillProgressStore): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DRILL_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // 隐私模式或配额满了：跳过落盘，不打断做题
  }
}

function sanitizeBudgetResult(raw: any): DrillBudgetResult | null {
  if (!raw || typeof raw !== 'object' || typeof raw.ts !== 'string') return null;
  const measured = typeof raw.measured === 'number' ? raw.measured : 0;
  const limit = typeof raw.limit === 'number' ? raw.limit : 0;
  const ok = Boolean(raw.ok);
  return {
    ts: raw.ts,
    measured,
    limit,
    ok,
    // 早期记录没有 correct：ok 必然正确；没 ok 但计数在预算内，只能是答案错了；
    // 超预算的旧记录无从得知，按「正确但超预算」展示
    correct: typeof raw.correct === 'boolean' ? raw.correct : ok || measured > limit,
    codeHash: typeof raw.codeHash === 'string' ? raw.codeHash : '',
  };
}

function sanitizeBudget(raw: any): { last: DrillBudgetResult | null; passedAt: string | null } {
  return {
    last: sanitizeBudgetResult(raw?.last),
    passedAt: typeof raw?.passedAt === 'string' ? raw.passedAt : null,
  };
}

function sanitizeStep(raw: any): DrillStepState {
  const attempts: DrillAttempt[] = Array.isArray(raw?.attempts)
    ? raw.attempts
        .filter((a: any) => a && typeof a === 'object' && typeof a.ts === 'string')
        .slice(-DRILL_CONFIG.maxAttemptsPerStep)
        .map((a: any) => ({
          ts: a.ts,
          stepId: typeof a.stepId === 'string' ? a.stepId : '',
          codeHash: typeof a.codeHash === 'string' ? a.codeHash : '',
          passedCases: typeof a.passedCases === 'number' ? a.passedCases : 0,
          totalCases: typeof a.totalCases === 'number' ? a.totalCases : 0,
          allPassed: Boolean(a.allPassed),
          outcomes:
            a.outcomes && typeof a.outcomes === 'object' && !Array.isArray(a.outcomes)
              ? a.outcomes
              : {},
          assisted: Boolean(a.assisted),
        }))
    : [];
  const stepPassedAt = typeof raw?.stepPassedAt === 'string' ? raw.stepPassedAt : null;
  return {
    attempts,
    aidRevealed: Boolean(raw?.aidRevealed),
    hintsRevealed: typeof raw?.hintsRevealed === 'number' ? raw.hintsRevealed : 0,
    // PR1 的记录没有 ordinaryPassedAt：整体通过意味着普通测试也当时就通过了
    ordinaryPassedAt:
      typeof raw?.ordinaryPassedAt === 'string' ? raw.ordinaryPassedAt : stepPassedAt,
    stepPassedAt,
    completedMode:
      raw?.completedMode === 'assisted' || raw?.completedMode === 'unassisted'
        ? raw.completedMode
        : null,
    budget: sanitizeBudget(raw?.budget),
  };
}

export function loadDrillProgress(drillId: string, stepIds: string[]): DrillProgress {
  const store = loadDrillStore();
  const entry = store[drillId];
  if (!entry) return emptyDrillProgress(drillId, stepIds);

  const steps: Record<string, DrillStepState> = {};
  for (const id of stepIds) {
    steps[id] = sanitizeStep(entry.steps?.[id]);
  }

  return {
    ...emptyDrillProgress(drillId, stepIds),
    currentStepId: stepIds.includes(entry.currentStepId) ? entry.currentStepId : stepIds[0],
    startedAt: typeof entry.startedAt === 'string' ? entry.startedAt : null,
    updatedAt:
      typeof entry.updatedAt === 'string' && Number.isFinite(Date.parse(entry.updatedAt))
        ? entry.updatedAt
        : new Date().toISOString(),
    steps,
    skippedAt: typeof entry.skippedAt === 'string' ? entry.skippedAt : null,
    completedAt: typeof entry.completedAt === 'string' ? entry.completedAt : null,
  };
}

export function saveDrillProgress(progress: DrillProgress): void {
  if (typeof window === 'undefined') return;
  const store = loadDrillStore();
  const next: DrillProgress = { ...progress, updatedAt: new Date().toISOString() };
  store[progress.drillId] = next;
  saveDrillStore(store);
  dispatchUpdate(progress.drillId);
}

/**
 * 重算完成状态：
 *   - 一步完成 = 普通测试通过（ordinaryPassedAt）且（不是 judge 步骤，或预算通过）。
 *   - 整条 drill 完成 = 所有步骤完成。
 */
function maybeComplete(progress: DrillProgress, budgetSteps: string[]): void {
  let latestCompletion: number = 0;
  for (const id of Object.keys(progress.steps)) {
    const step = progress.steps[id];
    if (step.stepPassedAt) {
      latestCompletion = Math.max(latestCompletion, Date.parse(step.stepPassedAt));
      continue;
    }
    const budgetOk = !budgetSteps.includes(id) || Boolean(step.budget.passedAt);
    if (step.ordinaryPassedAt && budgetOk) {
      const budgetAt = step.budget.passedAt ? Date.parse(step.budget.passedAt) : 0;
      const at = Math.max(Date.parse(step.ordinaryPassedAt), budgetAt);
      step.stepPassedAt = new Date(at).toISOString();
      if (!step.completedMode) step.completedMode = 'unassisted';
      latestCompletion = Math.max(latestCompletion, at);
    }
  }

  const allDone = Object.keys(progress.steps).every(
    (id) => Boolean(progress.steps[id].stepPassedAt)
  );
  if (allDone && !progress.completedAt) {
    progress.completedAt = new Date(latestCompletion).toISOString();
  }

  const nextStep = Object.keys(progress.steps).find(
    (id) => !progress.steps[id].stepPassedAt
  );
  progress.currentStepId = nextStep ?? Object.keys(progress.steps).pop()!;
}

export type NewAttempt = {
  codeHash: string;
  passedCases: number;
  totalCases: number;
  allPassed: boolean;
  outcomes: Record<string, boolean>;
};

/**
 * 记录一次提交并更新步骤/整条 drill 的进度。
 *
 * 辅助曝光在这一步尝试**之前**读取：粘性曝光保证
 * 「先用辅助、再通过」的尝试绝不会被记成 unassisted。
 * budgetSteps 是需要额外预算检查的步骤 id（PR2）。
 */
export function recordAttempt(
  drillId: string,
  stepIds: string[],
  stepId: string,
  next: NewAttempt,
  budgetSteps: string[] = []
): DrillAttempt {
  const progress = loadDrillProgress(drillId, stepIds);
  const step = progress.steps[stepId];
  if (!step) {
    throw new Error(`Unknown drill step: ${drillId}/${stepId}`);
  }

  const assisted = step.aidRevealed;
  const attempt: DrillAttempt = {
    ts: new Date().toISOString(),
    stepId,
    assisted,
    ...next,
  };

  step.attempts.push(attempt);
  step.attempts = step.attempts.slice(-DRILL_CONFIG.maxAttemptsPerStep);

  if (!progress.startedAt) progress.startedAt = attempt.ts;

  if (attempt.allPassed && !step.ordinaryPassedAt) {
    step.ordinaryPassedAt = attempt.ts;
    step.completedMode = assisted ? 'assisted' : 'unassisted';
  }

  maybeComplete(progress, budgetSteps);
  saveDrillProgress(progress);
  return attempt;
}

/** 记录一次确定性预算检查并更新完成状态（PR2）。 */
export function recordBudgetResult(
  drillId: string,
  stepIds: string[],
  stepId: string,
  result: Omit<DrillBudgetResult, 'ts'>,
  budgetSteps: string[] = []
): DrillBudgetResult {
  const progress = loadDrillProgress(drillId, stepIds);
  const step = progress.steps[stepId];
  if (!step) {
    throw new Error(`Unknown drill step: ${drillId}/${stepId}`);
  }

  const record: DrillBudgetResult = {
    ...result,
    ts: new Date().toISOString(),
  };
  step.budget.last = record;
  if (record.ok && !step.budget.passedAt) {
    step.budget.passedAt = record.ts;
    if (!progress.startedAt) progress.startedAt = record.ts;
    // 普通测试先过、之后才用辅助再过预算：这一步实际是在辅助下完成的
    if (!step.stepPassedAt && step.aidRevealed) step.completedMode = 'assisted';
  }

  maybeComplete(progress, budgetSteps);
  saveDrillProgress(progress);
  return record;
}

/** 参考解法 / AI 帮助被实际使用：这一步的后续尝试都算 assisted。 */
export function revealAid(drillId: string, stepIds: string[], stepId: string): void {
  const progress = loadDrillProgress(drillId, stepIds);
  const step = progress.steps[stepId];
  if (!step) return;
  step.aidRevealed = true;
  saveDrillProgress(progress);
}

/** 逐条解锁提示。解锁一条提示同样算辅助曝光。返回新的已解锁条数。 */
export function recordHint(drillId: string, stepIds: string[], stepId: string): number {
  const progress = loadDrillProgress(drillId, stepIds);
  const step = progress.steps[stepId];
  if (!step) return 0;
  step.hintsRevealed += 1;
  step.aidRevealed = true;
  saveDrillProgress(progress);
  return step.hintsRevealed;
}

/** 跳过这次推荐：接下来按 config 的时间窗口不再重新推荐同一个 drill。 */
export function markSkipped(drillId: string, stepIds: string[]): void {
  const progress = loadDrillProgress(drillId, stepIds);
  progress.skippedAt = new Date().toISOString();
  saveDrillProgress(progress);
}
