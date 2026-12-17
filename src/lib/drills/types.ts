/**
 * 自适应练习（drill）的类型定义
 *
 * PR1：remediation 一条 drill，三步：diagnose / practice / transfer。
 * PR2：再加 stretch 一条 drill，practice / transfer 带确定性 budget judge。
 */

export type DrillStepId = 'diagnose' | 'practice' | 'transfer';

export interface DrillAttempt {
  ts: string;
  stepId: string;
  /** 提交源码的确定性 hash（FNV-1a 16 位十六进制）。 */
  codeHash: string;
  passedCases: number;
  totalCases: number;
  allPassed: boolean;
  /**
   * label -> passed。带 label 的测试用例里，只要有一条没通过，这个 label 就算失败。
   * 没有 label 的用例不进这张表。
   */
  outcomes: Record<string, boolean>;
  /**
   * 这次尝试开始时，本步骤是否已经用过任何辅助（提示 / 参考解法 / AI 帮助）。
   * 曝光是粘性的：一旦用过，之后的所有尝试都记作 assisted。
   */
  assisted: boolean;
  /** judge 步骤的额外说明：这次运行期间预算量（PR2 起可选）。 */
  budget?: { measured: number; limit: number; ok: boolean };
}

/** 确定性预算 judge 的一次结果（PR2）。 */
export interface DrillBudgetResult {
  ts: string;
  measured: number;
  limit: number;
  ok: boolean;
  /** 答案是否与可信 oracle 一致；ok = correct && measured <= limit。 */
  correct: boolean;
  codeHash: string;
}

export interface DrillStepState {
  attempts: DrillAttempt[];
  /** 粘性曝光标记：用过一次辅助后，这一步之后的所有尝试都算 assisted。 */
  aidRevealed: boolean;
  hintsRevealed: number;
  /** 普通测试用例全部通过的时间（judge 步骤还需要 budget 通过才算完成）。 */
  ordinaryPassedAt: string | null;
  /** 这一步整体通过的时间（普通测试 + 必要的 budget 都过了）。 */
  stepPassedAt: string | null;
  /** 第一次通过的尝试是 assisted 还是 unassisted；后面的通过不会改它。 */
  completedMode: 'assisted' | 'unassisted' | null;
  /** judge 步骤的预算检查结果。 */
  budget: { last: DrillBudgetResult | null; passedAt: string | null };
}

export interface DrillProgress {
  drillId: string;
  revision: 1;
  currentStepId: string;
  startedAt: string | null;
  updatedAt: string;
  steps: Record<string, DrillStepState>;
  skippedAt: string | null;
  completedAt: string | null;
}

/** localStorage key 下的整份记录：drillId -> DrillProgress */
export type DrillProgressStore = Record<string, DrillProgress>;
