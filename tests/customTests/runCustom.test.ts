/**
 * 自定义用例的执行：每条只跑一次，参数逐条严格解析，日志按用例分开。
 * Python 要 Pyodide 资源，这里不覆盖。
 */
import * as ts from 'typescript';
import { runCustomCasesPure } from '../../src/hooks/useWasmExecutor';

const twoSum = {
  id: 'two-sum',
  tags: ['array'],
  template: { js: 'function twoSum(nums, target) {}\nmodule.exports = twoSum;' },
  tests: [{ input: '[2,7,11,15],9', output: '[0,1]' }],
};

const correct = `
function twoSum(nums, target) {
  const seen = new Map();
  for (let i = 0; i < nums.length; i++) {
    if (seen.has(target - nums[i])) return [seen.get(target - nums[i]), i];
    seen.set(nums[i], i);
  }
  return [];
}
module.exports = twoSum;
`;

describe('runCustomCasesPure (javascript)', () => {
  it('returns the actual value per case and keeps ids and inputs', async () => {
    const runs = await runCustomCasesPure(twoSum, correct, 'javascript', [
      { id: 'a', input: '[2,7,11,15],9' },
      { id: 'b', input: '[3,2,4],6' },
    ]);

    expect(runs.map((run) => [run.id, run.input, run.actual, run.error])).toEqual([
      ['a', '[2,7,11,15],9', [0, 1], null],
      ['b', '[3,2,4],6', [1, 2], null],
    ]);
    expect(runs.every((run) => run.executionTime >= 0)).toBe(true);
  });

  it('reports a wrong answer as a plain value, with no error', async () => {
    const wrong = 'module.exports = function () { return [9, 9]; };';
    const [run] = await runCustomCasesPure(twoSum, wrong, 'javascript', [{ id: 'a', input: '[1,2],3' }]);

    expect(run.actual).toEqual([9, 9]);
    expect(run.error).toBeNull();
  });

  it('turns a throw into that case error and keeps running the rest', async () => {
    const code = `module.exports = function (nums) {
      console.log('before', nums.length);
      if (nums.length === 0) throw new Error('empty input');
      return nums.length;
    };`;
    const runs = await runCustomCasesPure(twoSum, code, 'javascript', [
      { id: 'boom', input: '[],0' },
      { id: 'ok', input: '[1,2,3],0' },
    ]);

    expect(runs[0].error).toBe('empty input');
    expect(runs[0].actual).toBeNull();
    expect(runs[0].logs.map((entry) => entry.text)).toEqual(['before 0']);
    expect(runs[1]).toMatchObject({ actual: 3, error: null });
    expect(runs[1].logs.map((entry) => entry.text)).toEqual(['before 3']);
  });

  it('makes a parse error that case error instead of throwing', async () => {
    const runs = await runCustomCasesPure(twoSum, correct, 'javascript', [
      { id: 'bad', input: '[1,2,,9' },
      { id: 'good', input: '[3,3],6' },
    ]);

    expect(runs[0].error).toMatch(/^Invalid input/);
    expect(runs[0].actual).toBeNull();
    expect(runs[1].actual).toEqual([0, 1]);
  });

  it('awaits an async solution', async () => {
    const code = 'module.exports = async function (a, b) { return a + b; };';
    const [run] = await runCustomCasesPure(twoSum, code, 'javascript', [{ id: 'a', input: '2,3' }]);

    expect(run).toMatchObject({ actual: 5, error: null });
  });

  it('reports a rejected async solution as an error', async () => {
    const code = 'module.exports = async function () { throw new Error("nope"); };';
    const [run] = await runCustomCasesPure(twoSum, code, 'javascript', [{ id: 'a', input: '1' }]);

    expect(run).toMatchObject({ actual: null, error: 'nope' });
  });

  it('gives each case fresh arguments even when the solution mutates them', async () => {
    const code = 'module.exports = function (nums) { nums.push(0); return nums.length; };';
    const runs = await runCustomCasesPure(twoSum, code, 'javascript', [
      { id: 'a', input: '[1]' },
      { id: 'b', input: '[1]' },
    ]);

    expect(runs.map((run) => run.actual)).toEqual([2, 2]);
  });

  it('converts linked lists both ways on linked-list problems', async () => {
    const problem = { id: 'reverse', tags: ['linked-list'], template: { js: '' }, tests: [] };
    const code = `module.exports = function (head) {
      let prev = null;
      while (head) { const next = head.next; head.next = prev; prev = head; head = next; }
      return prev;
    };`;
    const [run] = await runCustomCasesPure(problem, code, 'javascript', [{ id: 'a', input: '[1,2,3]' }]);

    expect(run.actual).toEqual([3, 2, 1]);
  });

  it('reports an unsupported language per case', async () => {
    const [run] = await runCustomCasesPure(twoSum, correct, 'cobol', [{ id: 'a', input: '1' }]);

    expect(run.error).toMatch(/Unsupported language/);
  });
});

describe('runCustomCasesPure (typescript)', () => {
  beforeAll(() => {
    // loadTypeScript 在浏览器里通过 <script> 拿到 window.ts，这里直接给它本地的编译器
    (global as any).window = { ts };
    (global as any).document = {
      createElement: () => ({}),
      head: { appendChild: (script: { onload: () => void }) => script.onload() },
    };
  });

  afterAll(() => {
    delete (global as any).window;
    delete (global as any).document;
  });

  it('transpiles and runs typed code', async () => {
    const code = `
function add(a: number, b: number): number {
  return a + b;
}
module.exports = add;
`;
    const [run] = await runCustomCasesPure(twoSum, code, 'typescript', [{ id: 'a', input: '2, 40' }]);

    expect(run).toMatchObject({ actual: 42, error: null });
  });
});
