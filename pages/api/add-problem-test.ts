/**
 * 把一条自定义输入加进题目的正式用例。
 *
 * 客户端只给输入；期望输出由服务端用题目的参考解法算，客户端传来的 output 一律忽略。
 * 参考解法必须先通过题目现有全部用例（referenceStatus === 'trusted'），否则算出来的值没有依据。
 * 任何失败路径都不写文件。不复用 update-problem：那个接口拿客户端数据整题覆盖。
 */
import type { NextApiRequest, NextApiResponse } from 'next';
import { expectedFor, referenceStatus } from '../../src/lib/customTests/reference';
import type { Expected } from '../../src/lib/customTests/types';
import { normalizeCaseInput, validateCaseInput } from '../../src/lib/customTests/validate';
import { readLibrary, writeLibrary } from '../../src/lib/server/problemLibrary';
import { createReferenceSandbox } from '../../src/lib/server/referenceSandbox';

type TestCase = { input: string; output: string; label?: string };

interface LibraryProblem {
  id: string;
  tags?: string[];
  drill?: unknown;
  solution?: { js?: string };
  tests?: TestCase[];
}

export type AddProblemTestReason =
  | 'bad-request'
  | 'not-found'
  | 'drill'
  | 'invalid-input'
  | 'reference-missing'
  | 'reference-untrusted'
  | 'reference-error'
  | 'duplicate'
  | 'write-failed';

export type AddProblemTestResponse =
  | { test: { input: string; output: string }; tests: TestCase[] }
  | { error: string; reason: AddProblemTestReason };

const STATUS: Record<AddProblemTestReason, number> = {
  'bad-request': 400,
  'not-found': 404,
  drill: 400,
  'invalid-input': 400,
  'reference-missing': 409,
  'reference-untrusted': 409,
  'reference-error': 422,
  duplicate: 409,
  'write-failed': 500,
};

function isDuplicate(tests: TestCase[] | undefined, input: string): boolean {
  const key = normalizeCaseInput(input);
  return (tests ?? []).some((t) => normalizeCaseInput(t.input) === key);
}

export default async function handler(req: NextApiRequest, res: NextApiResponse<AddProblemTestResponse>) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed', reason: 'bad-request' });
  }

  const fail = (reason: AddProblemTestReason, error: string) => res.status(STATUS[reason]).json({ error, reason });

  const { problemId, input: rawInput } = (req.body ?? {}) as { problemId?: unknown; input?: unknown };
  if (typeof problemId !== 'string' || !problemId || typeof rawInput !== 'string') {
    return fail('bad-request', 'problemId and input must be strings');
  }
  const input = rawInput.trim();
  const rootDir = process.env.APP_ROOT || process.cwd();

  let problems: LibraryProblem[];
  try {
    problems = readLibrary<LibraryProblem>(rootDir);
  } catch (error: any) {
    return fail('write-failed', `failed to read the problem library: ${error?.message || String(error)}`);
  }

  const problem = problems.find((p) => p.id === problemId);
  if (!problem) return fail('not-found', `problem "${problemId}" not found`);
  if (problem.drill) return fail('drill', 'drill problems use their own judge; their tests cannot be extended');

  const validation = validateCaseInput(problem, input);
  if (!validation.ok) {
    const detail = validation.detail ? `: ${validation.detail}` : '';
    return fail('invalid-input', `invalid input (${validation.reason})${detail}`);
  }

  // 参考解法在带超时的线程里跑：病态输入不能卡死服务端（桌面版里就是 Electron 主进程）
  const sandbox = createReferenceSandbox();
  let expected: Expected;
  try {
    const status = await referenceStatus(problem, sandbox.execute);
    if (status === 'missing') return fail('reference-missing', 'this problem has no reference solution');
    if (status === 'untrusted') {
      return fail('reference-untrusted', 'the reference solution does not pass the existing tests');
    }
    expected = await expectedFor(problem, input, sandbox.execute);
  } finally {
    sandbox.dispose();
  }
  if (expected.kind !== 'value') return fail('reference-error', 'the reference solution failed on this input');

  if (isDuplicate(problem.tests, input)) return fail('duplicate', 'an equivalent test already exists');

  // 上面有 await：期间别的请求可能已经写过题库。这里同步重读再追加，读和写之间不再让出事件循环
  let fresh: LibraryProblem[];
  try {
    fresh = readLibrary<LibraryProblem>(rootDir);
  } catch (error: any) {
    return fail('write-failed', `failed to read the problem library: ${error?.message || String(error)}`);
  }
  const target = fresh.find((p) => p.id === problemId);
  if (!target) return fail('not-found', `problem "${problemId}" not found`);
  if (target.solution?.js !== problem.solution?.js) {
    return fail('reference-untrusted', 'the reference solution changed during the request; retry');
  }
  if (isDuplicate(target.tests, input)) return fail('duplicate', 'an equivalent test already exists');

  const test = { input, output: JSON.stringify(expected.value) };
  target.tests = [...(target.tests ?? []), test];
  try {
    writeLibrary(rootDir, fresh);
  } catch (error: any) {
    return fail('write-failed', `failed to write the problem library: ${error?.message || String(error)}`);
  }

  return res.status(200).json({ test, tests: target.tests });
}
