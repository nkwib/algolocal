/**
 * 一次训练计划的编排：新题 + 复习 + 变体。
 *
 * 三条线各司其职：
 *   - 新题：从「尝试次数最少的 tag」里挑还没做过的题，优先简单难度；
 *   - 复习：复习队列的第一条（到期的 tag + 最久没碰的载体题）；
 *   - 变体：和复习同一个 tag 的、另一道做过的题；没有就退回未做过的同 tag 题（不与新题重复）；
 *   - Drill 题（hiddenFromList）三条线都不推荐。
 * 全部确定性，方便测试；换题时以 tag 为单位的规则来自
 * design/learning-system-ideas.md 的「1 new + 1 stale + 1 variant」。
 */
import { buildReviewQueue, isListedProblem } from './queue';
import type { PracticeAttemptEvent } from '../practiceStats';
import type { ReviewProblemLite } from './queue';

export interface SessionProblem {
  problemId: string;
  tag: string;
}

export interface SessionPlan {
  newProblem: SessionProblem | null;
  review: SessionProblem | null;
  variant: SessionProblem | null;
}

export interface SessionOptions {
  nowMs?: number;
  /** 新题不从这些 tag 里挑；不传则不排除。 */
  excludeTags?: string[];
}

const DIFFICULTY_ORDER: Record<string, number> = { Easy: 0, Medium: 1, Hard: 2 };

function difficultyRank(problem: ReviewProblemLite): number {
  return DIFFICULTY_ORDER[problem.difficulty] ?? 3;
}

export function buildSessionPlan(
  events: PracticeAttemptEvent[],
  allProblems: ReviewProblemLite[],
  options: SessionOptions = {}
): SessionPlan {
  const nowMs = options.nowMs ?? Date.now();
  const excluded = new Set((options.excludeTags ?? []).map((tag) => tag.toLowerCase()));
  const problems = allProblems.filter(isListedProblem);

  const tagsByProblem = new Map<string, string[]>();
  for (const problem of problems) {
    const tags = Array.isArray(problem.tags) ? problem.tags.filter((tag) => typeof tag === 'string') : [];
    if (typeof problem.id === 'string' && tags.length > 0) tagsByProblem.set(problem.id, tags);
  }

  const attempted = new Set(events.map((event) => event.problemId));

  // 每个 tag 的尝试次数（一道题带多个 tag 时每个 tag 都计）
  const attemptsByTag = new Map<string, number>();
  for (const event of events) {
    for (const tag of tagsByProblem.get(event.problemId) ?? []) {
      attemptsByTag.set(tag, (attemptsByTag.get(tag) ?? 0) + 1);
    }
  }

  // —— 复习：队列第一条 ——
  const [firstDue] = buildReviewQueue(events, problems, { nowMs, maxItems: 1 });
  const review: SessionProblem | null = firstDue
    ? { problemId: firstDue.problemId, tag: firstDue.tag }
    : null;

  // —— 新题：没做过的题里、tag 尝试次数最少的那个 tag，优先简单难度 ——
  const freshProblems = problems.filter((problem) => !attempted.has(problem.id));
  let newProblem: SessionProblem | null = null;
  if (freshProblems.length > 0) {
    const candidates = freshProblems
      .map((problem) => {
        const tags = (problem.tags ?? []).filter((tag) => !excluded.has(tag.toLowerCase()));
        if (tags.length === 0) return null;
        const tag = [...tags].sort(
          (a, b) => (attemptsByTag.get(a) ?? 0) - (attemptsByTag.get(b) ?? 0) || a.localeCompare(b)
        )[0];
        return { problem, tag };
      })
      .filter((item): item is { problem: ReviewProblemLite; tag: string } => item !== null);

    candidates.sort(
      (a, b) =>
        (attemptsByTag.get(a.tag) ?? 0) - (attemptsByTag.get(b.tag) ?? 0) ||
        a.tag.localeCompare(b.tag) ||
        difficultyRank(a.problem) - difficultyRank(b.problem) ||
        a.problem.id.localeCompare(b.problem.id)
    );

    if (candidates[0]) {
      newProblem = { problemId: candidates[0].problem.id, tag: candidates[0].tag };
    }
  }

  // —— 变体：同 tag 的另一道题，做过的优先（换一道验证迁移）；不和新题重复 ——
  let variant: SessionProblem | null = null;
  if (review) {
    const sameTag = problems.filter(
      (problem) =>
        problem.id !== review.problemId &&
        problem.id !== newProblem?.problemId &&
        (problem.tags ?? []).includes(review.tag)
    );
    const attemptedFirst = sameTag
      .filter((problem) => attempted.has(problem.id))
      .sort((a, b) => a.id.localeCompare(b.id));
    const fresh = sameTag
      .filter((problem) => !attempted.has(problem.id))
      .sort((a, b) => difficultyRank(a) - difficultyRank(b) || a.id.localeCompare(b.id));
    const pick = attemptedFirst[0] ?? fresh[0];
    if (pick) variant = { problemId: pick.id, tag: review.tag };
  }

  return { newProblem, review, variant };
}
