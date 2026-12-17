/**
 * 确定性预算 judge 的存在性证明。
 *
 * 在真实执行边界（executeJavaScript）上跑两种参考实现：
 *   - Bellman-Ford：每轮全扫一遍边，图上需要近 n 轮才收敛 -> 超预算。
 *   - 朴素 Dijkstra：边只扫一遍（建邻接表）-> 达标且答案正确。
 * 全程零计时断言：断言的是计数与答案，任何机器上结果一致。
 */

import { getDrillDefinition } from '../../src/lib/drills/definitions';
import { budgetFor, largeGraphSpec, oracleDistance, runBudgetJudge } from '../../src/lib/drills/judge';

const BELLMAN_FORD = `
function shortestDistance(n, edges, start, end) {
  const dist = new Array(n).fill(Infinity);
  dist[start] = 0;
  for (let k = 0; k < n; k++) {
    let changed = false;
    for (const [u, v, w] of edges) {
      if (dist[u] + w < dist[v]) { dist[v] = dist[u] + w; changed = true; }
      if (dist[v] + w < dist[u]) { dist[u] = dist[v] + w; changed = true; }
    }
    if (!changed) break;
  }
  return dist[end] === Infinity ? -1 : dist[end];
}
module.exports = shortestDistance;
`;

const DIJKSTRA = `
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

const SEED = getDrillDefinition('drill-sp-stretch-constraints')!
  .steps.find((s) => s.judge)!
  .judge!.seed;

describe('the edge-scan budget judge', () => {
  it('produces a deterministic large case whose oracle answer is finite', () => {
    const a = largeGraphSpec(SEED);
    const b = largeGraphSpec(SEED);
    expect(a.edges).toEqual(b.edges);
    expect(a.n).toBe(b.n);
    expect(oracleDistance(a.n, a.edges, a.start, a.end)).not.toBe(-1);
  });

  it('rejects Bellman-Ford on the budget despite it being correct', async () => {
    const result = await runBudgetJudge(BELLMAN_FORD, SEED);
    expect(result.error).toBeNull();
    expect(result.correct).toBe(true);
    expect(result.measured).toBeGreaterThan(result.limit);
    expect(result.ok).toBe(false);
  });

  it('accepts the one-pass Dijkstra with the same graph, zero timing involved', async () => {
    const result = await runBudgetJudge(DIJKSTRA, SEED);
    expect(result.error).toBeNull();
    expect(result.correct).toBe(true);
    expect(result.measured).toBeLessThanOrEqual(result.limit);
    expect(result.ok).toBe(true);
    const spec = largeGraphSpec(SEED);
    expect(result.limit).toBe(budgetFor(spec.n, spec.m));
  });

  it('rejects a wrong answer even when it stays under budget', async () => {
    const WRONG_BUT_CHEAP = `
function shortestDistance(n, edges, start, end) {
  return -1;
}
module.exports = shortestDistance;
`;
    const result = await runBudgetJudge(WRONG_BUT_CHEAP, SEED);
    expect(result.correct).toBe(false);
    expect(result.ok).toBe(false);
  });

  // 先用不经过 get 的批量读取把边拷出来，再在拷贝上跑 Bellman-Ford
  const bellmanFordOnCopy = (copy: string) => `
function shortestDistance(n, edges, start, end) {
  const E = ${copy};
  const dist = new Array(n).fill(Infinity);
  dist[start] = 0;
  for (let k = 0; k < n; k++) {
    let changed = false;
    for (const [u, v, w] of E) {
      if (dist[u] + w < dist[v]) { dist[v] = dist[u] + w; changed = true; }
      if (dist[v] + w < dist[u]) { dist[u] = dist[v] + w; changed = true; }
    }
    if (!changed) break;
  }
  return dist[end] === Infinity ? -1 : dist[end];
}
module.exports = shortestDistance;
`;

  it.each([
    ['Object.getOwnPropertyDescriptors', 'Object.values(Object.getOwnPropertyDescriptors(edges)).filter((d) => Array.isArray(d.value)).map((d) => d.value)'],
    ['Reflect.getOwnPropertyDescriptor', 'Reflect.ownKeys(edges).filter((k) => k !== "length").map((k) => Reflect.getOwnPropertyDescriptor(edges, k).value)'],
    ['Object.values', 'Object.values(edges)'],
  ])('charges a bulk copy through %s per element', async (_name, copy) => {
    const result = await runBudgetJudge(bellmanFordOnCopy(copy), SEED);
    expect(result.error).toBeNull();
    expect(result.correct).toBe(true);
    expect(result.measured).toBeGreaterThanOrEqual(largeGraphSpec(SEED).m);
  });
});
