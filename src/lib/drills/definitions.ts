/**
 * curated drill 目录（PR2：remediation + stretch 两条）。
 *
 * 内容（题目文本、带 label 的用例）都在 problems.json 里，
 * 这里只声明结构：步骤顺序、哪几个步骤是带诊断 label 的 probe、
 * 命名失败模式（named pattern），以及 judge 步骤的确定性预算配置。
 *
 * 推荐器只会返回这份目录里的 drillId；PR3 之后目录会变长，
 * 但推荐逻辑不改变。
 */
import type { DrillStepId } from './types';

export interface LocalizedText {
  en: string;
  zh: string;
}

/** 确定性预算 judge 的配置。目前只有一种：边扫描计数。 */
export interface DrillStepJudge {
  kind: 'edge-scan-budget';
  /** 大图生成用的固定种子：每次运行得到完全相同的图。 */
  seed: number;
}

export interface DrillStepDefinition {
  id: DrillStepId;
  order: number;
  problemId: string;
  /** probe 供证据使用；transfer / stretch 步骤不是 evidence 来源。 */
  probe: boolean;
  /** practice 步骤的渐进式提示，逐条解锁（只在首次尝试之后可用）。 */
  hints?: LocalizedText[];
  /** judge 步骤：普通测试之外还要通过确定性预算检查。 */
  judge?: DrillStepJudge;
}

export interface DrillDefinition {
  id: string;
  skillId: string;
  kind: 'remediation' | 'stretch';
  title: LocalizedText;
  /** 该 family 的诊断词汇表：带这些 label 的用例参与证据匹配。stretch 为空。 */
  vocabLabels: string[];
  /** 命名失败模式。方向敏感：反向模式永远不算同一个诊断。 */
  pattern: { failed: string[]; passed: string[] };
  steps: DrillStepDefinition[];
}

export interface SkillDefinition {
  skillId: string;
  /** 普通练习里带这些 tag 的问题，算作这个 skill 的传统统计证据。 */
  tags: string[];
  /** remediation drill。 */
  drillId: string;
  /** stretch drill（PR2 起）。 */
  stretchDrillId: string;
}

export const SKILLS: SkillDefinition[] = [
  {
    skillId: 'shortest-path-basics',
    tags: ['shortest-path'],
    drillId: 'drill-sp-shortest-route',
    stretchDrillId: 'drill-sp-stretch-constraints',
  },
];

/**
 * 目录顺序有意义：第一条是 remediation（推荐器拿它收集 probe 证据）。
 *
 * 关于「为什么普通题没有诊断 label」（gap c 的记录）：
 * 题库里唯一带 shortest-path 标签的普通题是 minimum-critical-path-cost，
 * 它在 tests/api/solutions.test.ts 的 KNOWN_BROKEN 清单里（题面与用例对不上）。
 * 给一道自相矛盾的题加诊断 label 没有意义，所以目前命名失败模式的
 * 证据只来自 drill 的 probe 题；等题库里有健康的同类题，再按 MODIFY-PROBLEMS-GUIDE
 * 给 tests[i] 补 label 即可，推荐器无需任何改动。
 */
export const DRILL_CATALOGUE: DrillDefinition[] = [
  {
    id: 'drill-sp-shortest-route',
    skillId: 'shortest-path-basics',
    kind: 'remediation',
    title: {
      en: 'The shortest route, not the first route',
      zh: '最短路，而不是第一条路',
    },
    vocabLabels: ['reachable', 'shortest'],
    pattern: { failed: ['shortest'], passed: ['reachable'] },
    steps: [
      {
        id: 'diagnose',
        order: 1,
        problemId: 'drill-sp-probe-route',
        probe: true,
      },
      {
        id: 'practice',
        order: 2,
        problemId: 'drill-sp-probe-weighted',
        probe: true,
        hints: [
          {
            en: 'Finding a route and finding the shortest route are two different jobs. First make your search visit every path, not just the first one it finds.',
            zh: '找到一条路和找到最短路是两件事。先让搜索把每条路径都走一遍，而不是停在第一条找到的路上。',
          },
          {
            en: 'When you reach a node through several routes, keep the best distance seen so far and let the shorter one replace the longer one.',
            zh: '同一个节点可能从多条路到达。记住到每个节点的最短距离，遇到更短的就替换掉更长的。',
          },
          {
            en: 'The search should expand nodes in order of their current best distance, and stop when the target first comes out of the list.',
            zh: '按「当前到该节点的最短距离」的顺序展开节点，目标节点第一次被取出时就可以停。',
          },
        ],
      },
      {
        id: 'transfer',
        order: 3,
        problemId: 'drill-sp-transfer-harbor',
        probe: false,
      },
    ],
  },
  {
    id: 'drill-sp-stretch-constraints',
    skillId: 'shortest-path-basics',
    kind: 'stretch',
    title: {
      en: 'From correct baseline to constrained scale',
      zh: '从正确的基线到受约束的规模',
    },
    vocabLabels: [],
    pattern: { failed: [], passed: [] },
    steps: [
      {
        id: 'diagnose',
        order: 1,
        problemId: 'drill-sp-stretch-baseline',
        probe: false,
      },
      {
        id: 'practice',
        order: 2,
        problemId: 'drill-sp-stretch-budget',
        probe: false,
        judge: { kind: 'edge-scan-budget', seed: 7357 },
        hints: [
          {
            en: 'Your small-case solution is correct. Before optimizing, try the budget check once: it reports how many edge reads your code performs on a large graph. The count, not the wall clock, decides the gate.',
            zh: '你的小规模解法是对的。动手优化前先跑一次预算检查：它统计你的代码在大图上读取了多少次边。门槛由计数决定，与运行耗时无关。',
          },
          {
            en: 'An algorithm that rescans all edges once per node reads about n times m edges. Think about which node can be finalized after one full pass.',
            zh: '每处理一个节点就把所有边重扫一遍的算法，总共要读约 n × m 次边。想一想：一轮完整扫描之后，哪个节点的距离一定是最终的。',
          },
          {
            en: 'If you finalize the closest unfinished node on each pass and only relax its own edges, the total number of edge reads drops to roughly m.',
            zh: '每轮只确定「未完成节点里距离最近」的那一个，并且只松驰它自己的边，边的总读取次数就会降到接近 m。',
          },
        ],
      },
      {
        id: 'transfer',
        order: 3,
        problemId: 'drill-sp-stretch-transfer',
        probe: false,
        judge: { kind: 'edge-scan-budget', seed: 929 },
      },
    ],
  },
];

export function getDrillDefinition(drillId: string): DrillDefinition | null {
  return DRILL_CATALOGUE.find((d) => d.id === drillId) ?? null;
}

export function getSkillByDrillId(drillId: string): SkillDefinition | null {
  const drill = getDrillDefinition(drillId);
  if (!drill) return null;
  return SKILLS.find((s) => s.skillId === drill.skillId) ?? null;
}

export function stepIdsOf(drillId: string): DrillStepId[] {
  const def = getDrillDefinition(drillId);
  return def ? def.steps.map((s) => s.id) : [];
}

/** drill 里需要预算检查的步骤 id。 */
export function budgetStepIdsOf(drillId: string): DrillStepId[] {
  const def = getDrillDefinition(drillId);
  return def ? def.steps.filter((s) => s.judge).map((s) => s.id) : [];
}
