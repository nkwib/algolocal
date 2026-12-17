/**
 * 徽章 v0：从本地 attempt 事件里算出「已经证明了什么」。
 *
 * 原则（见 design/learning-system-ideas.md）：
 *   - 徽章是认证，不是货币：只认证发生过的事实，不给经验值、不按速度发奖；
 *   - 只认明确记录过的新事件：「无外援」要求 traceOpened / aiUsed / solutionViewed 明确为 false，
 *     旧版本事件缺字段时按「未知」处理，不会白送；
 *   - 全部确定性：同一批事件 + 同一时刻，永远算出同一结果。
 */
import { dateKeyLocal, type PracticeAttemptEvent } from '../practiceStats';

export interface BadgeProblemLite {
  id: string;
  tags?: string[];
}

export type BadgeId =
  | 'cold-clear'
  | 'no-lifeline'
  | 'comeback'
  | 'breadth'
  | 'deep-core'
  | 'interleaved-day';

export interface BadgeState {
  id: BadgeId;
  earned: boolean;
  /** 当前进度（已完成数量），不超过 target */
  progress: number;
  target: number;
  /** 达成条件的那个事件时间；未达成为 null */
  earnedAtMs: number | null;
}

const COMEBACK_MIN_FAILS = 3;
const COMEBACK_GAP_MS = 48 * 60 * 60 * 1000;
const BREADTH_TARGET = 5;
const DEEP_CORE_TAGS = ['dynamic-programming', 'graph'];
const DEEP_CORE_TARGET = 4;
const INTERLEAVE_TARGET = 2;

function parseTs(event: PracticeAttemptEvent): number {
  const ms = Date.parse(event.ts);
  return Number.isFinite(ms) ? ms : Number.NaN;
}

/** 按时间升序；同一毫秒时按 id 兜底，保证确定性。 */
function chronological(events: PracticeAttemptEvent[]): PracticeAttemptEvent[] {
  return [...events]
    .filter((event) => event && typeof event.problemId === 'string' && Number.isFinite(parseTs(event)))
    .sort((a, b) => {
      const delta = parseTs(a) - parseTs(b);
      return delta !== 0 ? delta : a.id.localeCompare(b.id);
    });
}

export function computeBadges(
  events: PracticeAttemptEvent[],
  problems: BadgeProblemLite[]
): BadgeState[] {
  const ordered = chronological(events);
  const tagsByProblem = new Map<string, string[]>();
  for (const problem of problems) {
    const tags = Array.isArray(problem?.tags) ? problem.tags.filter((tag) => typeof tag === 'string') : [];
    if (problem && typeof problem.id === 'string' && tags.length > 0) tagsByProblem.set(problem.id, tags);
  }

  // —— cold-clear：某题有史以来的第一次尝试就全过，且这次没用 AI、没看题解 ——
  const seenProblems = new Set<string>();
  let coldClearAt: number | null = null;
  for (const event of ordered) {
    if (seenProblems.has(event.problemId)) continue;
    seenProblems.add(event.problemId);
    if (coldClearAt !== null || !event.allPassed) continue;
    if (event.aiUsed !== true && event.solutionViewed !== true) coldClearAt = parseTs(event);
  }

  // —— no-lifeline：一次通过，且这次运行前没开过轨迹、没用过 AI、没看过题解 ——
  let noLifelineAt: number | null = null;
  for (const event of ordered) {
    if (!event.allPassed) continue;
    if (event.traceOpened === false && event.aiUsed === false && event.solutionViewed === false) {
      noLifelineAt = parseTs(event);
      break;
    }
  }

  // —— comeback：同一题失败 >= 3 次，最后一次失败 48 小时后再通过 ——
  const failsByProblem = new Map<string, number[]>();
  let comebackAt: number | null = null;
  for (const event of ordered) {
    const ts = parseTs(event);
    const fails = failsByProblem.get(event.problemId) ?? [];
    if (!event.allPassed) {
      fails.push(ts);
      failsByProblem.set(event.problemId, fails);
      continue;
    }
    if (fails.length >= COMEBACK_MIN_FAILS && ts - fails[fails.length - 1] >= COMEBACK_GAP_MS) {
      comebackAt = comebackAt === null ? ts : comebackAt;
    }
    // 通过即清零：之后的失败要重新攒，旧失败不能被一次很久以后的复做白白兑现
    failsByProblem.delete(event.problemId);
  }

  // —— breadth：通过过的题覆盖 >= 5 个不同 tag ——
  const solvedTags = new Set<string>();
  let breadthAt: number | null = null;
  for (const event of ordered) {
    if (!event.allPassed) continue;
    const tags = tagsByProblem.get(event.problemId) ?? [];
    for (const tag of tags) solvedTags.add(tag);
    if (breadthAt === null && solvedTags.size >= BREADTH_TARGET) breadthAt = parseTs(event);
  }

  // —— deep-core：DP / 图 这两类硬题里通过过 >= 4 道不同的题 ——
  const solvedCore = new Set<string>();
  let deepCoreAt: number | null = null;
  for (const event of ordered) {
    if (!event.allPassed) continue;
    const tags = tagsByProblem.get(event.problemId) ?? [];
    if (tags.some((tag) => DEEP_CORE_TAGS.includes(tag))) solvedCore.add(event.problemId);
    if (deepCoreAt === null && solvedCore.size >= DEEP_CORE_TARGET) deepCoreAt = parseTs(event);
  }

  // —— interleaved-day：同一天里通过 >= 2 道题，且它们的 tag 组合不完全相同 ——
  // 按 tag 组合计数：一道多 tag 的题单独不算交错，tag 完全相同的两道题也不算
  const tagSetsByDay = new Map<string, Set<string>>();
  let interleavedAt: number | null = null;
  for (const event of ordered) {
    if (!event.allPassed) continue;
    const tags = tagsByProblem.get(event.problemId) ?? [];
    if (tags.length === 0) continue;
    const day = dateKeyLocal(event.ts);
    let daySets = tagSetsByDay.get(day);
    if (!daySets) {
      daySets = new Set();
      tagSetsByDay.set(day, daySets);
    }
    daySets.add(Array.from(new Set(tags)).sort().join('\u0000'));
    if (interleavedAt === null && daySets.size >= INTERLEAVE_TARGET) interleavedAt = parseTs(event);
  }

  const badge = (
    id: BadgeId,
    progress: number,
    target: number,
    earnedAt: number | null
  ): BadgeState => ({
    id,
    earned: earnedAt !== null && progress >= target,
    progress: Math.min(progress, target),
    target,
    earnedAtMs: earnedAt,
  });

  return [
    badge('cold-clear', coldClearAt !== null ? 1 : 0, 1, coldClearAt),
    badge('no-lifeline', noLifelineAt !== null ? 1 : 0, 1, noLifelineAt),
    // comeback 的进度按「某题未兑现的失败次数」最大值展示；没拿到之前最多到 target-1，
    // 因为还差一次 48h 后的通过，锁着的徽章不能显示满格
    badge(
      'comeback',
      comebackAt !== null
        ? COMEBACK_MIN_FAILS
        : Math.min(comebackProgress(failsByProblem), COMEBACK_MIN_FAILS - 1),
      COMEBACK_MIN_FAILS,
      comebackAt
    ),
    badge('breadth', solvedTags.size, BREADTH_TARGET, breadthAt),
    badge('deep-core', solvedCore.size, DEEP_CORE_TARGET, deepCoreAt),
    badge('interleaved-day', interleavedAt !== null ? 1 : 0, 1, interleavedAt),
  ];
}

function comebackProgress(failsByProblem: Map<string, number[]>): number {
  let best = 0;
  for (const fails of failsByProblem.values()) {
    if (fails.length > best) best = fails.length;
  }
  return best;
}
