/**
 * AI 变体题目的验证与落库（PR3）。
 *
 * 格式只允许「题目数据」：title / description / tests。
 * 示例不收模型写的：从验证过的用例里挑出来，用 oracle 的值重新生成。
 * 模型永远不提供 runner、参考解法或评分代码：
 *   - template.js 由验证器合成（canonical 签名）；
 *   - solution.js 由验证器合成（它就是要写成 oracle 的那个 Dijkstra）；
 *   - 期望输出全部由可信 oracle 重算，模型给的数字只用作比对对象。
 *
 * 落库是全有或全无：任何一步失败都不写文件。
 * 验证里还要确认 canonical 错误做法（DFS 找第一条路）在这个候选上
 * 会于至少一个 shortest 用例失败、同时通过所有 reachable 用例，
 * 否则这道题没有区分度，直接拒绝。
 */
import * as fs from 'fs';
import * as path from 'path';
import { deepEqual, executeJavaScript, parseTestInput } from '../../hooks/useWasmExecutor';
import { oracleDistance } from './judge';

export interface VariationDraft {
  id?: string;
  title: { en: string; zh: string };
  difficulty?: string;
  description: { en: string; zh: string };
  tests: Array<{ input: string; output: string; label?: string }>;
}

export interface FullProblem {
  id: string;
  title: { en: string; zh: string };
  difficulty: 'Easy' | 'Medium' | 'Hard';
  tags: string[];
  description: { en: string; zh: string };
  examples: Array<{ input: string; output: string }>;
  template: { js: string };
  solution: { js: string };
  tests: Array<{ input: string; output: string; label?: string }>;
}

export type VariationValidation =
  | { ok: true; problem: FullProblem }
  | { ok: false; errors: string[] };

/**
 * 典型错误做法：DFS 沿着邻接表顺序找到第一条到终点的路就返回，
 * 从不比较代价。它是「找到一条路，但不是最短路」的具象化，
 * 也是区分度检查的判据。
 */
export const CANONICAL_WRONG_SOLUTION = `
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
      var v = adj[u][i][0], w = adj[u][i][1];
      if (seen.has(v)) continue;
      var d = dfs(v, dist + w);
      if (d !== null) return d;
    }
    return null;
  }
  var d = dfs(start, 0);
  return d === null ? -1 : d;
}
module.exports = shortestDistance;
`;

/** 合成参考解法：它同时就是期望输出背后的可信 oracle。 */
export const CANONICAL_SOLUTION = `
function shortestDistance(n, edges, start, end) {
  const adj = Array.from({ length: n }, () => []);
  for (const [u, v, w] of edges) { adj[u].push([v, w]); adj[v].push([u, w]); }
  const dist = new Array(n).fill(Infinity);
  const done = new Array(n).fill(false);
  dist[start] = 0;
  for (let pass = 0; pass < n; pass++) {
    let u = -1;
    for (let i = 0; i < n; i++) {
      if (!done[i] && (u === -1 || dist[i] < dist[u])) u = i;
    }
    if (u === -1 || dist[u] === Infinity) break;
    done[u] = true;
    if (u === end) break;
    for (const [v, w] of adj[u]) {
      if (dist[u] + w < dist[v]) dist[v] = dist[u] + w;
    }
  }
  return dist[end] === Infinity ? -1 : dist[end];
}
module.exports = shortestDistance;
`;

export const CANONICAL_TEMPLATE = `
function shortestDistance(n, edges, start, end) {
  // write your code here
}
module.exports = shortestDistance;
`;

interface ParsedCase {
  n: number;
  edges: Array<[number, number, number]>;
  start: number;
  end: number;
}

/**
 * 候选用例的规模上限：oracle、错误做法和参考解法都会在验证时把每条用例跑一遍，
 * 上限保证验证开销有界。权重限定为整数，期望值才能做精确相等比较。
 */
const MAX_NODES = 1000;
const MAX_EDGES = 5000;
const MAX_WEIGHT = 1_000_000;

function isIntIn(value: unknown, min: number, max: number): value is number {
  return Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
}

function parseCase(raw: string): ParsedCase | null {
  try {
    const args = parseTestInput(raw);
    if (!Array.isArray(args) || args.length !== 4) return null;
    const [n, edges, start, end] = args;
    if (!isIntIn(n, 2, MAX_NODES)) return null;
    if (!isIntIn(start, 0, n - 1) || !isIntIn(end, 0, n - 1)) return null;
    if (!Array.isArray(edges) || edges.length > MAX_EDGES) return null;
    const wellFormed = edges.every(
      (e: unknown) =>
        Array.isArray(e) &&
        e.length === 3 &&
        isIntIn(e[0], 0, n - 1) &&
        isIntIn(e[1], 0, n - 1) &&
        isIntIn(e[2], 0, MAX_WEIGHT)
    );
    if (!wellFormed) return null;
    return { n, edges: edges as Array<[number, number, number]>, start, end };
  } catch {
    return null;
  }
}

async function labelOutcome(
  source: string,
  cases: Array<{ input: string; output: string; label?: string }>
): Promise<{ byLabel: Record<string, boolean>; allPassed: boolean }> {
  const byLabel: Record<string, boolean> = {};
  let allPassed = true;
  for (const testCase of cases) {
    const parsed = parseCase(testCase.input);
    if (!parsed) {
      allPassed = false;
      continue;
    }
    const outcome = await executeJavaScript(
      source,
      [parsed.n, parsed.edges, parsed.start, parsed.end],
      false
    );
    const expected = JSON.parse(testCase.output);
    const passed =
      outcome.error === null && Number.isFinite(expected) && deepEqual(outcome.result, expected);
    if (!passed) allPassed = false;
    if (testCase.label) {
      byLabel[testCase.label] =
        testCase.label in byLabel ? byLabel[testCase.label] && passed : passed;
    }
  }
  return { byLabel, allPassed };
}

/** 每个 label 取第一条用例做示例；调用前用例已经过 oracle 校验。 */
function examplesFrom(
  tests: Array<{ input: string; output: string; label?: string }>
): Array<{ input: string; output: string }> {
  const picked = ['shortest', 'reachable']
    .map((label) => tests.find((t) => t.label === label))
    .filter((t): t is { input: string; output: string; label?: string } => Boolean(t));
  return picked.map((t) => {
    const c = parseCase(t.input)!;
    return {
      input: `n = ${c.n}, edges = ${JSON.stringify(c.edges)}, start = ${c.start}, end = ${c.end}`,
      output: String(oracleDistance(c.n, c.edges, c.start, c.end)),
    };
  });
}

export async function validateDrillVariation(draft: VariationDraft): Promise<VariationValidation> {
  const errors: string[] = [];

  if (!draft || typeof draft !== 'object') {
    return { ok: false, errors: ['Draft is missing or not an object'] };
  }
  if (typeof draft.title?.en !== 'string' || draft.title.en.trim().length === 0) {
    errors.push('title.en must be a non-empty string');
  }
  if (typeof draft.title?.zh !== 'string' || draft.title.zh.trim().length === 0) {
    errors.push('title.zh must be a non-empty string');
  }
  if (typeof draft.description?.en !== 'string' || draft.description.en.trim().length === 0) {
    errors.push('description.en must be a non-empty string');
  }
  if (typeof draft.description?.zh !== 'string' || draft.description.zh.trim().length === 0) {
    errors.push('description.zh must be a non-empty string');
  }
  if (
    draft.difficulty !== undefined &&
    draft.difficulty !== 'Easy' &&
    draft.difficulty !== 'Medium' &&
    draft.difficulty !== 'Hard'
  ) {
    errors.push('difficulty must be Easy, Medium or Hard when present');
  }
  if (!Array.isArray(draft.tests) || draft.tests.length < 3) {
    errors.push('at least 3 test cases are required');
  }

  const tests: Array<{ input: string; output: string; label?: string }> = [];
  if (Array.isArray(draft.tests)) {
    draft.tests.forEach((test, index) => {
      if (typeof test?.input !== 'string' || test.input.trim().length === 0) {
        errors.push(`test ${index + 1}: input must be a non-empty string`);
      }
      let expected: unknown = null;
      try {
        expected = JSON.parse(test.output);
      } catch {
        expected = null;
      }
      if (!Number.isFinite(expected)) {
        errors.push(`test ${index + 1}: output must be a JSON number`);
      }
      if (test.input && parseCase(test.input) === null) {
        errors.push(
          `test ${index + 1}: input must be "n, [[u,v,w],...], start, end" with integers, ` +
            `2 <= n <= ${MAX_NODES}, at most ${MAX_EDGES} edges, node indices below n and weights 0..${MAX_WEIGHT}`
        );
      }
      if (test?.label !== undefined && test.label !== 'reachable' && test.label !== 'shortest') {
        errors.push(`test ${index + 1}: label must be "reachable" or "shortest" when present`);
      }
      tests.push(test);
    });
  }

  const labelled = {
    reachable: tests.filter((t) => t.label === 'reachable').length,
    shortest: tests.filter((t) => t.label === 'shortest').length,
  };
  if (labelled.reachable < 1) errors.push('at least one test must carry label "reachable"');
  if (labelled.shortest < 1) errors.push('at least one test must carry label "shortest"');

  if (errors.length > 0) return { ok: false, errors };

  // 期望值全部由 oracle 重算：模型给的数字只用来比对
  tests.forEach((test, index) => {
    const parsed = parseCase(test.input!);
    if (!parsed) return; // 已在上面报错
    const expected = JSON.parse(test.output);
    const truth = oracleDistance(parsed.n, parsed.edges, parsed.start, parsed.end);
    if (truth !== expected) {
      errors.push(`test ${index + 1}: expected output is ${expected} but the oracle computes ${truth}`);
    }
  });
  if (errors.length > 0) return { ok: false, errors };

  // 区分度检查：canonical 错误做法必须通过所有 reachable、并至少失败一个 shortest
  const wrong = await labelOutcome(CANONICAL_WRONG_SOLUTION, tests);
  if (wrong.byLabel.reachable === false) {
    errors.push('the canonical DFS-first route fails a reachable case; the candidate is mislabelled');
  } else if (wrong.byLabel.shortest !== false) {
    errors.push(
      'the canonical DFS-first route passes every shortest case; the candidate cannot tell the mistake apart'
    );
  }

  // 边界一致性：合成参考解法必须通过全部用例（oracle 一致性在理论上已保证，这里走一遍执行器）
  const canonical = await labelOutcome(CANONICAL_SOLUTION, tests);
  if (!canonical.allPassed) {
    errors.push('the synthesized reference solution does not pass the candidate tests');
  }

  if (errors.length > 0) return { ok: false, errors };

  const baseId = draft.id && /^[a-z0-9-]+$/.test(draft.id) ? draft.id : 'sp-ai-variation';
  return {
    ok: true,
    problem: {
      id: baseId,
      title: draft.title,
      difficulty: (draft.difficulty as 'Easy' | 'Medium' | 'Hard') || 'Medium',
      tags: ['graph', 'shortest-path'],
      description: draft.description,
      examples: examplesFrom(tests),
      template: { js: CANONICAL_TEMPLATE },
      solution: { js: CANONICAL_SOLUTION },
      tests,
    },
  };
}

function readProblems(rootDir: string, file: string): FullProblem[] {
  const full = path.join(rootDir, file);
  return JSON.parse(fs.readFileSync(full, 'utf8'));
}

function writeProblems(rootDir: string, file: string, problems: FullProblem[]): void {
  const full = path.join(rootDir, file);
  fs.writeFileSync(full, JSON.stringify(problems, null, 2) + '\n', 'utf8');
}

/**
 * 把通过验证的题目追加到两份题库副本里。id 冲突时追加数字后缀。
 * 写入发生在所有检查通过之后；调用方必须保证这一点。
 */
export function saveVariation(
  problem: FullProblem,
  rootDir: string,
  files: { pub: string; src: string } = {
    pub: path.join('public', 'problems.json'),
    src: path.join('problems', 'problems.json'),
  }
): FullProblem {
  const pub = readProblems(rootDir, files.pub);
  const srcPath = path.join(rootDir, files.src);

  let finalId = problem.id;
  let counter = 1;
  while (pub.some((p) => p.id === finalId)) {
    counter += 1;
    finalId = `${problem.id}-${counter}`;
  }
  const finalProblem: FullProblem = { ...problem, id: finalId };
  pub.push(finalProblem);
  writeProblems(rootDir, files.pub, pub);
  if (fs.existsSync(path.dirname(srcPath))) {
    writeProblems(rootDir, files.src, pub);
  }
  return finalProblem;
}

export type ValidateAndSaveResult =
  | { ok: true; problem: FullProblem }
  | { ok: false; errors: string[] };

/** 验证 + 落库的组合入口：验证不通过时一个字节都不会写。 */
export async function validateAndSave(
  draft: VariationDraft,
  rootDir: string
): Promise<ValidateAndSaveResult> {
  const validation = await validateDrillVariation(draft);
  if (!validation.ok) return validation;
  try {
    const problem = saveVariation(validation.problem, rootDir);
    return { ok: true, problem };
  } catch (error: any) {
    return { ok: false, errors: [`failed to save: ${error?.message || String(error)}`] };
  }
}
