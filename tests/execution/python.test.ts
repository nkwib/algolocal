/**
 * 算法题的 Python 路径，跑在 public/llmlab/pyodide/ 那份本地 Pyodide 上（和浏览器 Worker 用的同一份）。
 */
import { join } from 'path';
import { loadPythonRuntime } from '../../src/lib/llmlab/python/runtime';
import { createCachedLoader, runProblemJob, type RuntimeLoaders } from '../../src/lib/execution/jobs';

const INDEX_URL = join(__dirname, '..', '..', 'public', 'llmlab', 'pyodide') + '/';

let runtimes: RuntimeLoaders;

beforeAll(async () => {
  const py = await loadPythonRuntime({ indexURL: INDEX_URL });
  runtimes = {
    typescript: createCachedLoader(async () => {
      throw new Error('unused');
    }),
    python: createCachedLoader(async () => py.raw),
  };
}, 120_000);

const job = (code: string, input: string, functionName = 'solve') => ({
  kind: 'run' as const,
  language: 'python',
  code,
  input,
  strictInput: true,
  isLinkedList: false,
  functionName,
});

describe('python jobs', () => {
  it('runs a solution, captures print and converts dicts', async () => {
    const code = `def solve(nums, k):\n    print('len', len(nums))\n    return {'sum': sum(nums) + k, 'items': nums}`;
    const result = await runProblemJob(job(code, '[1,2,3], 4'), runtimes, () => undefined);
    expect(result).toMatchObject({ result: { sum: 10, items: [1, 2, 3] }, error: null });
    expect(result.logs.map((l) => l.text)).toEqual(['len 3']);
  });

  it('returns null for None, also inside lists', async () => {
    const none = await runProblemJob(job('def solve(x):\n    return None', '1'), runtimes, () => undefined);
    expect(none.result).toBeNull();
    const nested = await runProblemJob(job('def solve(x):\n    return [x, None]', '1'), runtimes, () => undefined);
    expect(nested.result).toEqual([1, null]);
  });

  it('benchmarks and compares against the expected value', async () => {
    const result = await runProblemJob(
      { ...job('def solve(a, b):\n    return a + b', '2, 3'), kind: 'benchmark', strictInput: false, expected: 5 },
      runtimes,
      () => undefined
    );
    expect(result).toMatchObject({ passed: true, error: null });
    expect(result.times).toHaveLength(3);
  });

  it('records a trace and converts None in the traced result', async () => {
    const code = 'def solve(n):\n    total = 0\n    for i in range(n):\n        total += i\n    return None';
    const result = await runProblemJob({ ...job(code, '3'), kind: 'trace', breakpoints: [] }, runtimes, () => undefined);
    expect(result.error).toBeNull();
    expect(result.result).toBeNull();
    expect(result.trace.steps.length).toBeGreaterThan(0);
  });
});
