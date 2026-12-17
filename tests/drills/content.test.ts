/**
 * PR1 的 curated 题目内容闸门。
 *
 * 三道 drill 题都必须：
 *   - 参考解法（solution.js）通过自己的全部用例（solutions.test.ts 也会再验一遍）；
 *   - 在两个 probe 上，典型的错误做法（DFS 找到的第一条路）恰好
 *     通过所有 reachable 用例、并在至少一个 shortest 用例上失败。
 * 后者就是「命名失败模式」在内容层面的存在性证明：如果没有这样的用例，
 * 推荐器即使在两个 probe 上都看到同一个签名，也诊断不出任何真实区别。
 */

import fs from 'fs';
import path from 'path';
import {
  deepEqual,
  executeJavaScript,
  parseTestInput,
} from '../../src/hooks/useWasmExecutor';
import { getDrillDefinition } from '../../src/lib/drills/definitions';

interface TestCase {
  input: string;
  output: string;
  label?: string;
}

interface Problem {
  id: string;
  title: { en: string; zh: string };
  difficulty: string;
  tags: string[];
  description: { en: string; zh: string };
  examples?: Array<{ input: string; output: string }>;
  template: Record<string, string>;
  solution?: Record<string, string>;
  tests: TestCase[];
  drill?: { drillId: string; stepId: string; hiddenFromList?: boolean };
}

const problems: Problem[] = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), 'public', 'problems.json'), 'utf8')
);
const sourceProblems: Problem[] = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), 'problems', 'problems.json'), 'utf8')
);

const byId = new Map(problems.map((p) => [p.id, p]));

/**
 * 典型的错误做法：DFS 沿着邻接表顺序走，找到第一条到终点的路就返回它的长度，
 * 从不与其它路线比较。这正是「找到了一条路，但不是最短路」的具象化。
 * 权重为 1（未加权 probe）或 edge[2]（加权 probe）。
 */
const DFS_FIRST_ROUTE = `
function shortestDistance(n, edges, start, end) {
  var adj = Array.from({ length: n }, function () { return []; });
  for (var i = 0; i < edges.length; i++) {
    var e = edges[i];
    var u = e[0], v = e[1], w = e.length > 2 ? e[2] : 1;
    adj[u].push([v, w]);
    adj[v].push([u, w]);
  }
  var seen = new Set();
  function dfs(u, dist) {
    if (u === end) return dist;
    seen.add(u);
    for (var i = 0; i < adj[u].length; i++) {
      var nxt = adj[u][i][0], w = adj[u][i][1];
      if (seen.has(nxt)) continue;
      var d = dfs(nxt, dist + w);
      if (d !== null) return d;
    }
    return null;
  }
  var d = dfs(start, 0);
  return d === null ? -1 : d;
}
module.exports = shortestDistance;
`;

async function run(source: string, testCase: TestCase): Promise<{ result: any; error: string | null }> {
  const args = parseTestInput(testCase.input);
  return executeJavaScript(source, args, false);
}

async function outcomeAgainst(source: string, problem: Problem): Promise<Record<string, boolean>> {
  const outcome: Record<string, boolean> = {};
  for (const testCase of problem.tests) {
    const { result, error } = await run(source, testCase);
    const passed = error === null && deepEqual(result, JSON.parse(testCase.output));
    if (testCase.label) {
      outcome[testCase.label] =
        testCase.label in outcome ? outcome[testCase.label] && passed : passed;
    }
  }
  return outcome;
}

async function passesEveryTest(source: string, problem: Problem): Promise<boolean> {
  for (const testCase of problem.tests) {
    const { result, error } = await run(source, testCase);
    if (error !== null || !deepEqual(result, JSON.parse(testCase.output))) return false;
  }
  return true;
}

describe('the curated drill problems', () => {
  it('all exist in both library copies', () => {
    const drillProbeIds = ['drill-sp-probe-route', 'drill-sp-probe-weighted', 'drill-sp-transfer-harbor'];
    for (const id of drillProbeIds) {
      const pub = problems.find((p) => p.id === id);
      const src = sourceProblems.find((p) => p.id === id);
      expect(pub).toBeDefined();
      expect(JSON.stringify(pub)).toBe(JSON.stringify(src));
    }
  });

  it('every drill step in the catalogue points at a real problem', () => {
    for (const drillId of ['drill-sp-shortest-route', 'drill-sp-stretch-constraints']) {
      const def = getDrillDefinition(drillId);
      expect(def).not.toBeNull();
      expect(def!.steps).toHaveLength(3);
      for (const step of def!.steps) {
        expect(byId.get(step.problemId)).toBeDefined();
      }
    }
  });

  it('the reference solution passes every labelled case on both probes', async () => {
    const def = getDrillDefinition('drill-sp-shortest-route')!;
    for (const step of def.steps) {
      const problem = byId.get(step.problemId)!;
      expect(problem.solution?.js?.trim()).toBeTruthy();
      const outcome = await outcomeAgainst(problem.solution!.js, problem);
      expect(Object.values(outcome).every(Boolean)).toBe(true);
    }
  });

  it('rejects the DFS-first route on a shortest case while it clears every reachable case', async () => {
    const def = getDrillDefinition('drill-sp-shortest-route')!;
    for (const step of def.steps.filter((s) => s.probe)) {
      const problem = byId.get(step.problemId)!;
      const outcome = await outcomeAgainst(DFS_FIRST_ROUTE, problem);

      expect(outcome.reachable).toBe(true);
      expect(outcome.shortest).toBe(false);

      const labelled = problem.tests.filter((t) => t.label);
      expect(labelled.length).toBeGreaterThanOrEqual(2);
    }
  });

  it('the transfer problem has no labels and its reference solution passes it', async () => {
    const def = getDrillDefinition('drill-sp-shortest-route')!;
    const transfer = byId.get(def.steps[2].problemId)!;
    expect(transfer.tests.every((t) => !t.label)).toBe(true);
    const outcome = await outcomeAgainst(transfer.solution!.js, transfer);
    expect(Object.values(outcome).every(Boolean)).toBe(true);
  });

  it('the stretch problems ship in both copies and their reference solutions pass every test', async () => {
    const def = getDrillDefinition('drill-sp-stretch-constraints')!;
    // 练习与迁移两步都配了确定性预算 judge
    expect(def.steps[1].judge).toBeDefined();
    expect(def.steps[2].judge).toBeDefined();
    for (const step of def.steps) {
      const pub = problems.find((p) => p.id === step.problemId);
      const src = sourceProblems.find((p) => p.id === step.problemId);
      expect(pub).toBeDefined();
      expect(JSON.stringify(pub)).toBe(JSON.stringify(src));
      const problem = byId.get(step.problemId)!;
      expect(problem.solution?.js?.trim()).toBeTruthy();
      expect(await passesEveryTest(problem.solution!.js, problem)).toBe(true);
    }
  });
});
