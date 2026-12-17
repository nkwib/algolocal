/**
 * 复习队列 v0：从本地的 attempt 事件里算出「该重做哪个题型」。
 *
 * 只读、确定性、可注入时钟：输入是 practice-attempt-events-v1 的事件和题目元数据，
 * 输出是到期题型列表。这里不做掌握度建模（那是下一步，见
 * design/learning-system-ideas.md 的 decayed-Beta spec）；v0 只回答一个问题：
 * 「这个 tag 已经多久没碰了，上一次碰的时候过没过？」。
 *
 * 规则：
 *   - 复习单位是 tag，不是题目。同 tag 内换一道题重做才有迁移价值，
 *     盯着同一道题重刷只是背答案。
 *   - 上一次全过：隔 cleanIntervalDays（默认 7 天）到期。
 *   - 上一次没全过：隔 failedIntervalDays（默认 3 天）到期。
 *   - 到期 tag 的载体题：该 tag 下最久没碰过、且尝试过的题。
 *   - 排序：逾期天数降序，同逾期时失败优先，再按 tag 名，保证确定性。
 */
import type { PracticeAttemptEvent } from '../practiceStats';

export interface ReviewProblemLite {
  id: string;
  title: { en: string; zh: string };
  difficulty: string;
  tags?: string[];
  /** Drill 题（hiddenFromList）不进普通题列表，也不该被复习或编排推荐 */
  drill?: { hiddenFromList?: boolean };
}

export function isListedProblem(problem: ReviewProblemLite): boolean {
  return Boolean(problem) && !problem.drill?.hiddenFromList;
}

export interface ReviewQueueItem {
  tag: string;
  /** 与载体题一起到期的其它 tag（同一道题重做一次就能一起刷新）。 */
  tags: string[];
  /** 重做时打开的题：该 tag 下最久没碰过、且尝试过的题。 */
  problemId: string;
  dueAtMs: number;
  overdueDays: number;
  lastAttemptMs: number;
  lastAttemptPassed: boolean;
  /** 该 tag 下的尝试次数与题目数，给 UI 展示证据用。 */
  attempts: number;
  distinctProblems: number;
}

export interface ReviewQueueOptions {
  nowMs?: number;
  maxItems?: number;
  cleanIntervalDays?: number;
  failedIntervalDays?: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_CLEAN_INTERVAL_DAYS = 7;
const DEFAULT_FAILED_INTERVAL_DAYS = 3;
const DEFAULT_MAX_ITEMS = 3;

type TagAggregate = {
  tag: string;
  lastAttemptMs: number;
  lastAttemptPassed: boolean;
  attempts: number;
  /** problemId -> 该题在本 tag 下最晚一次尝试的时间。 */
  lastByProblem: Map<string, number>;
};

function aggregateByTag(
  events: PracticeAttemptEvent[],
  problems: ReviewProblemLite[],
  nowMs: number
): Map<string, TagAggregate> {
  const tagsByProblem = new Map<string, string[]>();
  for (const problem of problems) {
    if (!isListedProblem(problem) || typeof problem.id !== 'string') continue;
    const tags = Array.isArray(problem.tags)
      ? problem.tags.filter((tag) => typeof tag === 'string')
      : [];
    if (tags.length > 0) tagsByProblem.set(problem.id, tags);
  }

  const byTag = new Map<string, TagAggregate>();

  for (const event of events) {
    if (!event || typeof event.problemId !== 'string' || typeof event.ts !== 'string') continue;
    const tags = tagsByProblem.get(event.problemId);
    if (!tags) continue;

    const tsMs = Date.parse(event.ts);
    if (!Number.isFinite(tsMs) || tsMs > nowMs) continue;

    for (const tag of tags) {
      let aggregate = byTag.get(tag);
      if (!aggregate) {
        aggregate = {
          tag,
          lastAttemptMs: tsMs,
          lastAttemptPassed: Boolean(event.allPassed),
          attempts: 0,
          lastByProblem: new Map(),
        };
        byTag.set(tag, aggregate);
      }

      aggregate.attempts += 1;

      if (tsMs > aggregate.lastAttemptMs) {
        aggregate.lastAttemptMs = tsMs;
        aggregate.lastAttemptPassed = Boolean(event.allPassed);
      } else if (tsMs === aggregate.lastAttemptMs && event.allPassed) {
        // 同一毫秒内以「通过」为准：宁可晚点复习，也别把通过记成失败
        aggregate.lastAttemptPassed = true;
      }

      const prevProblemMs = aggregate.lastByProblem.get(event.problemId);
      if (prevProblemMs === undefined || tsMs > prevProblemMs) {
        aggregate.lastByProblem.set(event.problemId, tsMs);
      }
    }
  }

  return byTag;
}

function intervalDaysOf(aggregate: TagAggregate, options: Required<Pick<ReviewQueueOptions, 'cleanIntervalDays' | 'failedIntervalDays'>>): number {
  return aggregate.lastAttemptPassed ? options.cleanIntervalDays : options.failedIntervalDays;
}

export function buildReviewQueue(
  events: PracticeAttemptEvent[],
  problems: ReviewProblemLite[],
  options: ReviewQueueOptions = {}
): ReviewQueueItem[] {
  const nowMs = options.nowMs ?? Date.now();
  const maxItems = options.maxItems ?? DEFAULT_MAX_ITEMS;
  const intervals = {
    cleanIntervalDays: options.cleanIntervalDays ?? DEFAULT_CLEAN_INTERVAL_DAYS,
    failedIntervalDays: options.failedIntervalDays ?? DEFAULT_FAILED_INTERVAL_DAYS,
  };

  if (!Number.isFinite(nowMs) || maxItems <= 0) return [];

  const items: ReviewQueueItem[] = [];
  for (const aggregate of aggregateByTag(events, problems, nowMs).values()) {
    const dueAtMs = aggregate.lastAttemptMs + intervalDaysOf(aggregate, intervals) * DAY_MS;
    if (nowMs < dueAtMs) continue;

    // 载体题：最久没碰过的那道；并列时按 problemId 稳定排序
    let vehicleId: string | null = null;
    let vehicleMs = Number.POSITIVE_INFINITY;
    for (const [problemId, lastMs] of aggregate.lastByProblem) {
      if (lastMs < vehicleMs || (lastMs === vehicleMs && (vehicleId === null || problemId < vehicleId))) {
        vehicleId = problemId;
        vehicleMs = lastMs;
      }
    }
    if (!vehicleId) continue;

    items.push({
      tag: aggregate.tag,
      tags: [aggregate.tag],
      problemId: vehicleId,
      dueAtMs,
      overdueDays: Math.floor((nowMs - dueAtMs) / DAY_MS),
      lastAttemptMs: aggregate.lastAttemptMs,
      lastAttemptPassed: aggregate.lastAttemptPassed,
      attempts: aggregate.attempts,
      distinctProblems: aggregate.lastByProblem.size,
    });
  }

  items.sort((a, b) => {
    if (b.overdueDays !== a.overdueDays) return b.overdueDays - a.overdueDays;
    if (a.lastAttemptPassed !== b.lastAttemptPassed) return a.lastAttemptPassed ? 1 : -1;
    return a.tag.localeCompare(b.tag);
  });

  // 同一道载体题只出一行：一次重做会同时刷新它所有的到期 tag。
  // 多道题共享一个 tag 时仍分属不同载体，照旧各出一行。
  const merged: ReviewQueueItem[] = [];
  const byProblem = new Map<string, ReviewQueueItem>();
  for (const item of items) {
    const existing = byProblem.get(item.problemId);
    if (existing) {
      for (const tag of item.tags) {
        if (!existing.tags.includes(tag)) existing.tags.push(tag);
      }
      continue;
    }
    byProblem.set(item.problemId, item);
    merged.push(item);
  }

  return merged.slice(0, maxItems);
}

/** 没有到期项时，最早一个复习什么时间到期；完全没有可复习的记录时返回 null。 */
export function nextReviewAtMs(
  events: PracticeAttemptEvent[],
  problems: ReviewProblemLite[],
  options: ReviewQueueOptions = {}
): number | null {
  const nowMs = options.nowMs ?? Date.now();
  const intervals = {
    cleanIntervalDays: options.cleanIntervalDays ?? DEFAULT_CLEAN_INTERVAL_DAYS,
    failedIntervalDays: options.failedIntervalDays ?? DEFAULT_FAILED_INTERVAL_DAYS,
  };

  if (!Number.isFinite(nowMs)) return null;

  let earliest = Number.POSITIVE_INFINITY;
  for (const aggregate of aggregateByTag(events, problems, nowMs).values()) {
    const due = aggregate.lastAttemptMs + intervalDaysOf(aggregate, intervals) * DAY_MS;
    if (due < earliest) earliest = due;
  }

  return Number.isFinite(earliest) ? Math.max(earliest, nowMs) : null;
}
