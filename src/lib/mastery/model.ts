/**
 * 题型强度：decayed-Beta 掌握度。
 *
 * 完整推导见 design/learning-system-ideas.md。要点：
 *   - 每个 tag 一套 (alpha, beta, H, lastSeen)，先验 alpha0=3 beta0=5（起步持怀疑）；
 *   - 观测：干净通过 x=1 w=1；带辅助通过 x=0.6 w=0.5；失败 x=0 w=1；
 *   - 时间衰减把 alpha/beta 往先验拉：alpha' = a0 + (a-a0)*2^(-Δ/H)；
 *   - H 随证据增长：在 Δ>3 天时干净通过 H*=1.5，失败 H*=0.5，夹在 [1, 60] 天；
 *   - 观测单位是「一次练习」而不是「一次点运行」：同一题相邻事件间隔 < 30 分钟算同一次，
 *     只取第一次运行的结果（之后的运行都已经看过反馈，不是回忆），H 每次练习最多减半一次；
 *   - mastered = pRecall >= 阈值 且 证据量足够。n=1 的数据量下这是刻意的宽松：
 *     先让仪表能转起来，等轨迹和计时数据齐了再收紧。
 *
 * 全部确定性：同一批事件 + 同一时刻，结果相同。
 */
import type { PracticeAttemptEvent } from '../practiceStats';

export interface MasteryProblemLite {
  id: string;
  tags?: string[];
}

export interface PatternMastery {
  tag: string;
  /** 给定时刻还能想起这个题型的概率（0-1） */
  pRecall: number;
  /** 扣掉先验后的证据量（一次干净通过 = 1） */
  evidence: number;
  lastSeenMs: number;
  mastered: boolean;
}

export interface MasteryOptions {
  nowMs?: number;
  priorAlpha?: number;
  priorBeta?: number;
  initialHalfLifeDays?: number;
  /** 达到多少 pRecall 算掌握 */
  masteredRecall?: number;
  /** 扣掉先验后的证据至少要多少 */
  masteredEvidence?: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** 同一题两次事件间隔达到这个值，就算新的一次练习 */
const SESSION_GAP_MS = 30 * 60 * 1000;

type TagState = {
  tag: string;
  alpha: number;
  beta: number;
  halfLifeDays: number;
  lastSeenMs: number;
};

function decayToward(state: TagState, priorAlpha: number, priorBeta: number, untilMs: number): void {
  const deltaDays = (untilMs - state.lastSeenMs) / DAY_MS;
  if (!(deltaDays > 0)) return;
  const factor = Math.pow(2, -deltaDays / state.halfLifeDays);
  state.alpha = priorAlpha + (state.alpha - priorAlpha) * factor;
  state.beta = priorBeta + (state.beta - priorBeta) * factor;
  state.lastSeenMs = untilMs;
}

function observationOf(event: PracticeAttemptEvent): { x: number; w: number; clean: boolean } {
  if (!event.allPassed) return { x: 0, w: 1, clean: false };
  // 旧事件没有辅助字段：按「有辅助」算，不白送干净通过
  const clean =
    event.traceOpened === false && event.aiUsed === false && event.solutionViewed === false;
  return clean ? { x: 1, w: 1, clean: true } : { x: 0.6, w: 0.5, clean: false };
}

export function computePatternMastery(
  events: PracticeAttemptEvent[],
  problems: MasteryProblemLite[],
  options: MasteryOptions = {}
): PatternMastery[] {
  const nowMs = options.nowMs ?? Date.now();
  const priorAlpha = options.priorAlpha ?? 3;
  const priorBeta = options.priorBeta ?? 5;
  const initialHalfLifeDays = options.initialHalfLifeDays ?? 7;
  const masteredRecall = options.masteredRecall ?? 0.85;
  const masteredEvidence = options.masteredEvidence ?? 6;

  const tagsByProblem = new Map<string, string[]>();
  for (const problem of problems) {
    const tags = Array.isArray(problem?.tags) ? problem.tags.filter((tag) => typeof tag === 'string') : [];
    if (problem && typeof problem.id === 'string' && tags.length > 0) tagsByProblem.set(problem.id, tags);
  }

  const ordered = events
    .filter((event) => event && typeof event.problemId === 'string' && Number.isFinite(Date.parse(event.ts)))
    .sort((a, b) => {
      const delta = Date.parse(a.ts) - Date.parse(b.ts);
      return delta !== 0 ? delta : a.id.localeCompare(b.id);
    });

  // 折叠成练习：每次练习只保留第一条事件，作为这次的回忆观测
  const lastTsByProblem = new Map<string, number>();
  const sessionStarts: PracticeAttemptEvent[] = [];
  for (const event of ordered) {
    if (!tagsByProblem.has(event.problemId)) continue;
    const ts = Date.parse(event.ts);
    const previous = lastTsByProblem.get(event.problemId);
    lastTsByProblem.set(event.problemId, ts);
    if (previous === undefined || ts - previous >= SESSION_GAP_MS) sessionStarts.push(event);
  }

  const states = new Map<string, TagState>();

  for (const event of sessionStarts) {
    const tags = tagsByProblem.get(event.problemId)!;
    const ts = Date.parse(event.ts);
    const { x, w, clean } = observationOf(event);

    for (const tag of tags) {
      let state = states.get(tag);
      if (!state) {
        state = {
          tag,
          alpha: priorAlpha,
          beta: priorBeta,
          halfLifeDays: initialHalfLifeDays,
          lastSeenMs: ts,
        };
        states.set(tag, state);
      } else {
        // 先记下间隔再衰减：decayToward 会把 lastSeenMs 推到本次事件
        const gapDays = (ts - state.lastSeenMs) / DAY_MS;
        decayToward(state, priorAlpha, priorBeta, ts);

        // 间隔够久还能干净通过，说明记得牢：抬高半衰期；失败则减半
        if (clean && gapDays > 3) {
          state.halfLifeDays = Math.min(60, state.halfLifeDays * 1.5);
        }
        if (!event.allPassed) {
          state.halfLifeDays = Math.max(1, state.halfLifeDays * 0.5);
        }
      }

      state.alpha += w * x;
      state.beta += w * (1 - x);
    }
  }

  const result: PatternMastery[] = [];
  for (const state of states.values()) {
    decayToward(state, priorAlpha, priorBeta, nowMs);
    const total = state.alpha + state.beta;
    const pRecall = total > 0 ? state.alpha / total : 0;
    const evidence = Math.max(0, total - (priorAlpha + priorBeta));
    result.push({
      tag: state.tag,
      pRecall,
      evidence,
      lastSeenMs: state.lastSeenMs,
      mastered: pRecall >= masteredRecall && evidence >= masteredEvidence,
    });
  }

  result.sort((a, b) => {
    if (b.pRecall !== a.pRecall) return b.pRecall - a.pRecall;
    if (b.evidence !== a.evidence) return b.evidence - a.evidence;
    return a.tag.localeCompare(b.tag);
  });

  return result;
}
