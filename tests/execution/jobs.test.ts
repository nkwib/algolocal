/**
 * Worker 里跑的 job 处理函数：直接当纯函数调，运行时由测试注入。
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import * as ts from 'typescript';
import { convertPythonResult } from '../../src/lib/execution/core';
import {
  createCachedLoader,
  runProblemJob,
  toCloneable,
  type JobEvent,
  type RuntimeLoaders,
} from '../../src/lib/execution/jobs';

const ROOT = join(__dirname, '..', '..');

function loaders(): RuntimeLoaders & { tsLoads: () => number; transpiles: () => number } {
  let tsLoads = 0;
  let transpiles = 0;
  // 包一层计数：ts 的命名空间对象属性不可重定义，spyOn 用不了
  const counted = {
    ...ts,
    transpileModule: (...args: Parameters<typeof ts.transpileModule>) => {
      transpiles += 1;
      return ts.transpileModule(...args);
    },
  };
  return {
    typescript: createCachedLoader(async () => {
      tsLoads += 1;
      return counted;
    }),
    python: createCachedLoader(async () => {
      throw new Error('no python here');
    }),
    tsLoads: () => tsLoads,
    transpiles: () => transpiles,
  };
}

const base = { input: '[2,7,11,15], 9', strictInput: false, isLinkedList: false, functionName: 'twoSum' };
const twoSum = `
function twoSum(nums, target) {
  const seen = new Map();
  for (let i = 0; i < nums.length; i++) {
    if (seen.has(target - nums[i])) return [seen.get(target - nums[i]), i];
    seen.set(nums[i], i);
  }
}
module.exports = twoSum;`;

describe('runProblemJob: benchmark', () => {
  it('runs warmup + 3 measured runs, emits running before each, and compares in place', async () => {
    const events: JobEvent[] = [];
    const result = await runProblemJob(
      { ...base, kind: 'benchmark', language: 'javascript', code: twoSum, expected: [0, 1] },
      loaders(),
      (event) => events.push(event)
    );
    expect(result).toMatchObject({ result: [0, 1], error: null, passed: true });
    expect(result.times).toHaveLength(3);
    expect(events.filter((e) => e.type === 'running')).toHaveLength(4);
  });

  it('keeps only the first run logs', async () => {
    const code = `module.exports = function f(a) { console.log('hi', a); return a; };`;
    const result = await runProblemJob(
      { ...base, input: '5', kind: 'benchmark', language: 'javascript', code, functionName: 'f', expected: 5 },
      loaders(),
      () => undefined
    );
    expect(result.logs.map((l) => l.text)).toEqual(['hi 5']);
  });

  it('stops at a warmup error with the warmup time only', async () => {
    const code = `module.exports = function f() { throw new Error('bad'); };`;
    const result = await runProblemJob(
      { ...base, kind: 'benchmark', language: 'javascript', code, expected: 1 },
      loaders(),
      () => undefined
    );
    expect(result).toMatchObject({ error: 'bad', passed: false });
    expect(result.times).toHaveLength(1);
  });

  it('awaits an async solution instead of returning a Promise', async () => {
    const code = `module.exports = async function f(a) { return a * 2; };`;
    const result = await runProblemJob(
      { ...base, input: '21', kind: 'benchmark', language: 'javascript', code, expected: 42 },
      loaders(),
      () => undefined
    );
    expect(result).toMatchObject({ result: 42, passed: true });
  });

  it('loads the TypeScript compiler once, reports it, and transpiles once per job', async () => {
    const runtimes = loaders();
    const events: JobEvent[] = [];
    const code = `function twoSum(nums: number[], target: number): number[] { return [0, 1]; }\nmodule.exports = twoSum;`;
    const job = { ...base, kind: 'benchmark' as const, language: 'typescript', code, expected: [0, 1] };
    await expect(runProblemJob(job, runtimes, (e) => events.push(e))).resolves.toMatchObject({ passed: true });
    expect(runtimes.transpiles()).toBe(1);
    expect(events.slice(0, 2)).toEqual([
      { type: 'loading', runtime: 'typescript' },
      { type: 'loaded', runtime: 'typescript' },
    ]);

    events.length = 0;
    await runProblemJob(job, runtimes, (e) => events.push(e));
    expect(events.some((e) => e.type === 'loading')).toBe(false);
    expect(runtimes.tsLoads()).toBe(1);
  });
});

describe('runProblemJob: run', () => {
  it('parses custom input strictly and reports bad input without running', async () => {
    const events: JobEvent[] = [];
    const result = await runProblemJob(
      { ...base, input: '[1,2', strictInput: true, kind: 'run', language: 'javascript', code: twoSum },
      loaders(),
      (e) => events.push(e)
    );
    expect(result.error).toMatch(/^Invalid input:/);
    expect(events).toEqual([]);
  });

  it('runs linked-list problems with the list helpers', async () => {
    const code = `module.exports = function reverse(head) {
      let prev = null;
      while (head) { const next = head.next; head.next = prev; prev = head; head = next; }
      return prev;
    };`;
    const result = await runProblemJob(
      { ...base, input: '[1,2,3]', strictInput: true, isLinkedList: true, kind: 'run', language: 'javascript', code },
      loaders(),
      () => undefined
    );
    expect(result).toMatchObject({ result: [3, 2, 1], error: null });
  });

  it('reports a Python runtime that cannot load as an error', async () => {
    const events: JobEvent[] = [];
    const result = await runProblemJob(
      { ...base, kind: 'run', language: 'python', code: 'def twoSum(a, b): return 1' },
      loaders(),
      (e) => events.push(e)
    );
    expect(result.error).toBe('no python here');
    expect(events).toEqual([
      { type: 'loading', runtime: 'python' },
      { type: 'loaded', runtime: 'python', error: 'no python here' },
    ]);
  });
});

describe('runProblemJob: trace', () => {
  it('records a trace for JavaScript', async () => {
    const result = await runProblemJob(
      { ...base, kind: 'trace', language: 'javascript', code: twoSum, breakpoints: [] },
      loaders(),
      () => undefined
    );
    expect(result.result).toEqual([0, 1]);
    expect(result.trace.completed).toBe(true);
    expect(result.trace.steps.length).toBeGreaterThan(0);
  });

  it('emits partial traces while a long run keeps going', async () => {
    // 这段代码每转 100 圈让假时钟走 50ms，一共走 1 秒：轨迹的节流按假时间算
    (globalThis as any).__advanceFakeTime = (ms: number) => jest.advanceTimersByTime(ms);
    const code = `module.exports = function spin(n) {
      let total = 0;
      for (let i = 1; i <= 2000; i++) {
        total += 1;
        if (i % 100 === 0) globalThis.__advanceFakeTime(50);
      }
      return n;
    };`;
    const partials: number[] = [];
    await runProblemJob(
      { ...base, input: '1', kind: 'trace', language: 'javascript', code, breakpoints: [] },
      loaders(),
      (event) => {
        if (event.type === 'partial') partials.push(event.trace.steps.length);
      }
    );
    delete (globalThis as any).__advanceFakeTime;
    expect(partials.length).toBeGreaterThan(0);
    expect(partials[0]).toBeGreaterThan(0);
  });
});

describe('preload', () => {
  it('loads the runtime for the language and nothing for JavaScript', async () => {
    const runtimes = loaders();
    await expect(runProblemJob({ kind: 'preload', language: 'javascript' }, runtimes, () => undefined)).resolves.toEqual({ error: null });
    expect(runtimes.tsLoads()).toBe(0);
    await runProblemJob({ kind: 'preload', language: 'typescript' }, runtimes, () => undefined);
    expect(runtimes.tsLoads()).toBe(1);
  });
});

describe('toCloneable', () => {
  it('produces something structuredClone accepts, keeping plain data as is', () => {
    const cyclic: any = { a: 1 };
    cyclic.self = cyclic;
    class Point {
      constructor(public x: number, public y: number) {}
    }
    const value = {
      list: [1, 'two', null, undefined],
      fn: function named() {},
      sym: Symbol('s'),
      point: new Point(1, 2),
      map: new Map([['k', () => 1]]),
      cyclic,
    };
    const out = toCloneable(value) as any;
    expect(() => structuredClone(out)).not.toThrow();
    expect(out.list).toEqual([1, 'two', null, undefined]);
    expect(out.fn).toBe('[Function: named]');
    expect(out.sym).toBe('Symbol(s)');
    expect(out.point).toEqual({ x: 1, y: 2 });
    expect(out.map.get('k')).toBe('[Function]');
    expect(out.cyclic.self).toBe(out.cyclic);
  });
});

describe('convertPythonResult', () => {
  it('turns None (undefined after toJs) into null, also nested, and dicts into objects', () => {
    expect(convertPythonResult(undefined)).toBeNull();
    expect(convertPythonResult([1, undefined, [undefined]])).toEqual([1, null, [null]]);
    expect(convertPythonResult(new Map<string, unknown>([['a', undefined], ['b', [2]]]))).toEqual({ a: null, b: [2] });
  });
});

describe('offline', () => {
  it('has no CDN URL in the algorithm execution path', () => {
    const files = [
      'src/hooks/useWasmExecutor.ts',
      'src/lib/execution/assets.ts',
      'src/lib/execution/core.ts',
      'src/lib/execution/jobs.ts',
      'src/lib/execution/mainThreadRuntimes.ts',
      'src/lib/execution/problemRunner.ts',
      'src/workers/problemRunner.worker.ts',
    ];
    for (const file of files) {
      const source = readFileSync(join(ROOT, file), 'utf8');
      expect(source).not.toContain('cdn.jsdelivr.net');
      expect(source).not.toMatch(/\.loadPackage\s*\(/);
    }
  });
});
