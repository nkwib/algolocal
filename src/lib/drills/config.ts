/**
 * PR1 的可测试默认阈值。
 *
 * 这些是显式的工程默认值，不是研究结论：
 * 有证据指向同一个方向时才升级推荐，宁可不诊断也不误诊。
 */
export const DRILL_CONFIG = {
  /** 传统统计里至少要有这么多条同一 skill 的记录，才谈得上「提示话题」。 */
  legacyMinEvents: 3,
  /** 传统统计的通过率低于这个值才提示话题。 */
  legacyMaxPassRate: 0.5,
  /** 跳过后，同一个 drill 在这个窗口内不再重新推荐。 */
  skipLockoutHours: 24,
  /** 每一步最多保留的尝试条数，防止 localStorage 膨胀。 */
  maxAttemptsPerStep: 50,
} as const;
