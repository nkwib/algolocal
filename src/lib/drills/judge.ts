/**
 * 确定性预算 judge（PR2）。
 *
 * 门槛是「读取边数组的次数」，不是墙钟时间：
 * 同一段代码在任何机器上跑，计数都相同。
 *
 * 执行边界就是应用本身的执行边界：用户代码通过 useWasmExecutor
 * 的 executeCode 同款 new Function 沙箱运行，judge 把 edges 参数
 * 以**活引用**注入（不是 JSON 重建），每次整数下标读取、length
 * 读取以及属性描述符读取都计数。tests/drills/judge.test.ts 用 Bellman-Ford 和
 * Dijkstra 两种参考实现各跑一遍，断言 BF 超预算、Dijkstra 达标，
 * 全程零计时断言。
 */

export interface BudgetJudgeResult {
  correct: boolean;
  oracle: number;
  answer: number | null;
  measured: number;
  limit: number;
  ok: boolean;
  error: string | null;
}

export interface GraphSpec {
  n: number;
  m: number;
  edges: Array<[number, number, number]>;
  start: number;
  end: number;
}

/** 显式的预算公式：3m + n + 10。默认值，不是研究结论。 */
export function budgetFor(n: number, m: number): number {
  return 3 * m + n + 10;
}

/** mulberry32：固定种子生成完全相同的图。 */
function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 大图：一条 0 -> 1 -> ... -> n-1 的链保证连通，
 * 只加跨度为 2 的短弦（i, i+2）。直径仍是 ~n/2：
 * Bellman-Ford 这类每轮全扫一遍的算法需要上百轮才能收敛，
 * 计数上必然超预算；而一次性建邻接表的算法只读 m 次边。
 */
export function largeGraphSpec(seed: number): GraphSpec {
  const n = 420;
  const rand = mulberry32(seed);
  const edges: Array<[number, number, number]> = [];

  for (let i = 0; i < n - 1; i += 1) {
    edges.push([i, i + 1, 1 + Math.floor(rand() * 20)]);
  }

  // 短弦保持高直径，同时让 m 有规模
  for (let i = 0; i < n - 2; i += 1) {
    edges.push([i, i + 2, 1 + Math.floor(rand() * 100)]);
  }

  return { n, m: edges.length, edges, start: 0, end: n - 1 };
}

/** 可信 oracle：朴素 Dijkstra，不经过用户代码。 */
export function oracleDistance(n: number, edges: Array<[number, number, number]>, start: number, end: number): number {
  const adj: Array<Array<[number, number]>> = Array.from({ length: n }, () => []);
  for (const [u, v, w] of edges) {
    adj[u].push([v, w]);
    adj[v].push([u, w]);
  }
  const dist = new Array(n).fill(Infinity);
  const done = new Array(n).fill(false);
  dist[start] = 0;
  for (let pass = 0; pass < n; pass += 1) {
    let u = -1;
    for (let i = 0; i < n; i += 1) {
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

/**
 * 在真实执行边界内跑一次预算检查。
 *
 * 这里刻意不走 executeJavaScript：它把参数 JSON.stringify 后
 * 在包装函数里重建，Proxy 会在序列化时被拍平，之后的读取根本
 * 计不到数。judge 沿用它底层的同一套执行机制（new Function 沙箱，
 * 与 src/hooks/useWasmExecutor.ts 的 executeCode 完全一致），
 * 但把 edges 作为**活引用**注入函数作用域，
 * 让计数发生在用户代码真正读边的过程中。
 * 只支持同步 JavaScript/TypeScript 转译后的代码。
 */
export async function runBudgetJudge(code: string, seed: number): Promise<BudgetJudgeResult> {
  const spec = largeGraphSpec(seed);
  const limit = budgetFor(spec.n, spec.m);

  let measured = 0;
  const countRead = (prop: string | symbol) => {
    if (prop === 'length' || (typeof prop === 'string' && /^\d+$/.test(prop))) measured += 1;
  };
  // 属性描述符里带着值：Object.getOwnPropertyDescriptors / Object.values 这类批量读取
  // 不经过 get，必须在 getOwnPropertyDescriptor 上按元素计数。ownKeys 只暴露下标，按一次 length 计。
  const proxied = new Proxy(spec.edges, {
    get(target, prop, receiver) {
      countRead(prop);
      return Reflect.get(target, prop, receiver);
    },
    getOwnPropertyDescriptor(target, prop) {
      countRead(prop);
      return Reflect.getOwnPropertyDescriptor(target, prop);
    },
    ownKeys(target) {
      measured += 1;
      return Reflect.ownKeys(target);
    },
  });

  const oracle = oracleDistance(spec.n, spec.edges, spec.start, spec.end);

  const wrapped = `
  var module = { exports: null };
  ${code}
  var userExports = module.exports;
  if (typeof userExports !== 'function') {
    throw new Error('Must use module.exports = yourFunction to export function');
  }
  var result = userExports(${spec.n}, edges, ${spec.start}, ${spec.end});
  return result;
  `;

  let outcome: { result: any; error: string | null };
  const quietConsole = {
    log: () => {},
    warn: () => {},
    error: () => {},
    info: () => {},
    debug: () => {},
    table: () => {},
  };
  try {
    const fn = new Function('console', 'edges', wrapped);
    const result = fn(quietConsole, proxied);
    outcome = { result, error: null };
  } catch (error: any) {
    outcome = { result: null, error: error?.message || String(error) };
  }

  const resultValue = Number(outcome.result);
  const correct =
    outcome.error === null && Number.isFinite(resultValue) && resultValue === oracle;

  return {
    correct,
    oracle,
    answer: outcome.error === null && Number.isFinite(resultValue) ? resultValue : null,
    measured,
    limit,
    ok: correct && measured <= limit,
    error: outcome.error,
  };
}
