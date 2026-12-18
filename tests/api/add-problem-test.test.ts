/**
 * 加入正式用例接口：输出只由可信参考解法算，任何失败都不写文件。
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import handler from '../../pages/api/add-problem-test';

import { REFERENCE_TIMEOUT_MS } from '../../src/lib/server/referenceSandbox';

// 记下接口怎么建沙箱、每次让它跑哪个输入；超时本身用假时间推进，不真等
const mockSandboxTimeouts: Array<number | undefined> = [];
let mockOnExecute: ((input: string) => void) | undefined;
jest.mock('../../src/lib/server/referenceSandbox', () => {
  const actual = jest.requireActual('../../src/lib/server/referenceSandbox');
  return {
    ...actual,
    createReferenceSandbox: (timeoutMs?: number) => {
      mockSandboxTimeouts.push(timeoutMs);
      const sandbox = actual.createReferenceSandbox(timeoutMs);
      return {
        ...sandbox,
        execute: (source: string, input: string, options: unknown) => {
          const pending = sandbox.execute(source, input, options);
          mockOnExecute?.(input);
          return pending;
        },
      };
    },
  };
});

const REPO = path.join(__dirname, '..', '..');

function makeTempLibrary(): { root: string; files: string[]; snapshot: () => string[] } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'add-test-'));
  const files = [path.join(root, 'public', 'problems.json'), path.join(root, 'problems', 'problems.json')];
  for (const [i, rel] of [path.join('public', 'problems.json'), path.join('problems', 'problems.json')].entries()) {
    fs.mkdirSync(path.dirname(files[i]), { recursive: true });
    fs.copyFileSync(path.join(REPO, rel), files[i]);
  }
  // 比字符串而不是 Buffer：toEqual 对 Buffer 逐字节递归，比一次这两个文件就是几百毫秒
  return { root, files, snapshot: () => files.map((f) => fs.readFileSync(f, 'utf8')) };
}

function createFakeRes() {
  const res: any = {
    headers: {} as Record<string, string>,
    setHeader(name: string, value: string) {
      res.headers[name] = value;
    },
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(body: unknown) {
      res.jsonBody = body;
      return res;
    },
  };
  return res;
}

async function call(body: unknown, method = 'POST') {
  const res = createFakeRes();
  await handler({ method, body } as any, res);
  return res;
}

function testsOf(file: string, id: string) {
  return JSON.parse(fs.readFileSync(file, 'utf8')).find((p: any) => p.id === id).tests;
}

let lib: ReturnType<typeof makeTempLibrary>;
const prevRoot = process.env.APP_ROOT;

beforeEach(() => {
  lib = makeTempLibrary();
  process.env.APP_ROOT = lib.root;
});

afterEach(() => {
  fs.rmSync(lib.root, { recursive: true, force: true });
  mockSandboxTimeouts.length = 0;
  mockOnExecute = undefined;
});

afterAll(() => {
  if (prevRoot === undefined) delete process.env.APP_ROOT;
  else process.env.APP_ROOT = prevRoot;
});

describe('POST /api/add-problem-test', () => {
  it('appends the reference-computed output to both libraries and ignores a client output', async () => {
    const before = testsOf(lib.files[0], 'two-sum');
    const res = await call({ problemId: 'two-sum', input: '  [1,5,9], 14  ', output: '[99,99]' });

    expect(res.statusCode).toBe(200);
    const added = { input: '[1,5,9], 14', output: '[1,2]' };
    expect(res.jsonBody.test).toEqual(added);
    expect(res.jsonBody.tests).toEqual([...before, added]);
    for (const file of lib.files) expect(testsOf(file, 'two-sum')).toEqual([...before, added]);
    expect(fs.readFileSync(lib.files[0]).equals(fs.readFileSync(lib.files[1]))).toBe(true);
    expect(fs.readFileSync(lib.files[0], 'utf8').endsWith(']\n')).toBe(true);

    // 追加后 tests 的哈希变了，参考解法重新自检，仍然可信，可以继续加
    const next = await call({ problemId: 'two-sum', input: '[10,20,30], 50' });
    expect(next.statusCode).toBe(200);
    expect(next.jsonBody.tests).toHaveLength(before.length + 2);
  });

  it.each([
    ['an exact duplicate', '[2,7,11,15],9'],
    ['a whitespace-only variant', ' [ 2, 7, 11, 15 ] ,  9 '],
  ])('refuses %s with 409', async (_label, input) => {
    const snap = lib.snapshot();
    const res = await call({ problemId: 'two-sum', input });
    expect(res.statusCode).toBe(409);
    expect(res.jsonBody.reason).toBe('duplicate');
    expect(lib.snapshot()).toEqual(snap);
  });

  it.each([
    ['an untrusted reference', { problemId: 'maximum-subarray-sum-with-constraint', input: '[4,-1,2], 2' }, 409, 'reference-untrusted'],
    ['a missing reference', { problemId: 'binary-search-implementation', input: '[1,2,3], 2' }, 409, 'reference-missing'],
    ['a drill problem', { problemId: 'drill-sp-probe-route', input: '2, [[0,1,1]], 0, 1' }, 400, 'drill'],
    ['the wrong arity', { problemId: 'two-sum', input: '[1,2,3]' }, 400, 'invalid-input'],
    ['an unknown id', { problemId: 'no-such-problem', input: '[1], 1' }, 404, 'not-found'],
    ['a missing input', { problemId: 'two-sum' }, 400, 'bad-request'],
    ['a missing body', undefined, 400, 'bad-request'],
  ])('refuses %s and leaves both files byte-identical', async (_label, body, status, reason) => {
    const snap = lib.snapshot();
    const res = await call(body);
    expect(res.statusCode).toBe(status);
    expect(res.jsonBody.reason).toBe(reason);
    expect(typeof res.jsonBody.error).toBe('string');
    expect(lib.snapshot()).toEqual(snap);
  });

  it('includes the validator detail in an invalid-input error', async () => {
    const res = await call({ problemId: 'two-sum', input: '[1,2,3]' });
    expect(res.jsonBody.error).toContain('arity');
    expect(res.jsonBody.error).toContain('expected 2 argument(s), got 1');
  });

  it('maps a reference that returns nothing serializable to 422', async () => {
    // two-sum 的参考解法找不到答案时返回 undefined，存不成 JSON
    const snap = lib.snapshot();
    const res = await call({ problemId: 'two-sum', input: '[1,2], 100' });
    expect(res.statusCode).toBe(422);
    expect(res.jsonBody.reason).toBe('reference-error');
    expect(lib.snapshot()).toEqual(snap);
  });

  it('times out a reference that hangs on the input with 422 instead of blocking the server', async () => {
    // 参考解法能过现有用例（可信），只在这个输入上死循环
    const hanging = `function twoSum(nums, target) {
  if (target === 424242) { while (true) {} }
  const map = new Map();
  for (let i = 0; i < nums.length; i++) {
    const complement = target - nums[i];
    if (map.has(complement)) return [map.get(complement), i];
    map.set(nums[i], i);
  }
}
module.exports = twoSum;`;
    for (const file of lib.files) {
      const problems = JSON.parse(fs.readFileSync(file, 'utf8'));
      problems.find((p: any) => p.id === 'two-sum').solution.js = hanging;
      fs.writeFileSync(file, `${JSON.stringify(problems, null, 2)}\n`);
    }
    const snap = lib.snapshot();

    // 现有用例先在线程里真跑；轮到挂死的输入时，它的超时定时器已经挂上，再推进假时间
    const hangingRunStarted = new Promise<void>((resolve) => {
      mockOnExecute = (input) => { if (input.includes('424242')) resolve(); };
    });
    let settled = false;
    const pending = call({ problemId: 'two-sum', input: '[1,2], 424242' }).finally(() => { settled = true; });
    await hangingRunStarted;

    // 接口用的是默认超时，而默认值就是 3 秒
    expect(mockSandboxTimeouts).toEqual([undefined]);
    expect(REFERENCE_TIMEOUT_MS).toBe(3000);
    await jest.advanceTimersByTimeAsync(REFERENCE_TIMEOUT_MS - 1);
    expect(settled).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    const res = await pending;

    expect(res.statusCode).toBe(422);
    expect(res.jsonBody.reason).toBe('reference-error');
    expect(lib.snapshot()).toEqual(snap);
  });

  it('maps a failed write to 500 and keeps the files intact', async () => {
    const snap = lib.snapshot();
    const spy = jest.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw new Error('disk full');
    });
    try {
      const res = await call({ problemId: 'two-sum', input: '[1,5,9], 14' });
      expect(res.statusCode).toBe(500);
      expect(res.jsonBody.reason).toBe('write-failed');
    } finally {
      spy.mockRestore();
    }
    expect(lib.snapshot()).toEqual(snap);
  });

  it('answers 405 to anything but POST', async () => {
    const res = await call(undefined, 'GET');
    expect(res.statusCode).toBe(405);
    expect(res.headers.Allow).toBe('POST');
  });
});
