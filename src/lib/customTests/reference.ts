/**
 * 自定义用例的期望输出：永远由题目自带的 JS 参考解法在本地算出来，
 * 不论用户用什么语言写（参数是 JSON，和语言无关）。
 *
 * 参考解法要先过一道自洽检查：它必须通过题目现有的全部用例才算可信。
 * tests/api/solutions.test.ts 里 KNOWN_BROKEN 的两道题就是这样被挡住的，不需要硬编码清单。
 */
import { createConsoleCollector } from '../consoleCapture';
import { hashCode } from '../drills/hash';
import {
  deepEqual,
  executeJavaScript,
  parseTestInput,
  parseTestInputStrict,
  type CustomCaseRun,
} from '../../hooks/useWasmExecutor';
import type { CustomCaseResult, Expected, ReferenceStatus } from './types';

export interface ReferenceProblem {
  id: string;
  tags?: string[];
  solution?: { js?: string };
  tests?: Array<{ input: string; output: string }>;
}

// 每道题只留最新一份：题目或参考解法变了，key 跟着变，旧结果直接被替换
const statusCache = new Map<string, { key: string; status: Promise<ReferenceStatus> }>();

function referenceSource(problem: ReferenceProblem): string | null {
  const js = problem.solution?.js;
  return js && js.trim() ? js : null;
}

async function runReference(
  problem: ReferenceProblem,
  source: string,
  args: any[]
): Promise<{ result: any; error: string | null }> {
  // 参考解法里的 console 输出不该漏到宿主控制台
  const collector = createConsoleCollector('system');
  const outcome = await executeJavaScript(source, args, Boolean(problem.tags?.includes('linked-list')), collector);
  if (outcome.error) return { result: null, error: outcome.error };

  let result = outcome.result;
  if (result && typeof result.then === 'function') {
    try {
      result = await result;
    } catch (error: any) {
      return { result: null, error: error?.message || String(error) };
    }
  }
  return { result, error: null };
}

async function computeStatus(problem: ReferenceProblem, source: string): Promise<ReferenceStatus> {
  const tests = problem.tests ?? [];
  // 没有用例就没有任何证据证明参考解法是对的
  if (tests.length === 0) return 'untrusted';

  for (const test of tests) {
    let expected: unknown;
    try {
      expected = JSON.parse(test.output);
    } catch {
      return 'untrusted';
    }
    const { result, error } = await runReference(problem, source, parseTestInput(test.input));
    if (error || !deepEqual(result, expected)) return 'untrusted';
  }
  return 'trusted';
}

export async function referenceStatus(problem: ReferenceProblem): Promise<ReferenceStatus> {
  const source = referenceSource(problem);
  if (!source) return 'missing';

  const key = `${hashCode(source)}:${hashCode(JSON.stringify(problem.tests ?? []))}`;
  const cached = statusCache.get(problem.id);
  if (cached && cached.key === key) return cached.status;

  const status = computeStatus(problem, source);
  statusCache.set(problem.id, { key, status });
  return status;
}

export async function expectedFor(problem: ReferenceProblem, input: string): Promise<Expected> {
  const status = await referenceStatus(problem);
  if (status === 'missing') return { kind: 'unavailable', reason: 'no-reference' };
  if (status === 'untrusted') return { kind: 'unavailable', reason: 'reference-untrusted' };

  let args: any[];
  try {
    args = parseTestInputStrict(input);
  } catch {
    return { kind: 'unavailable', reason: 'reference-error' };
  }

  const { result, error } = await runReference(problem, referenceSource(problem)!, args);
  if (error) return { kind: 'unavailable', reason: 'reference-error' };

  // 按正式用例的存法（JSON 字符串）走一遍：这里显示的期望值，
  // 和「加入正式用例」之后 Submit 拿来比对的值必须是同一个
  const serialized = JSON.stringify(result);
  if (serialized === undefined) return { kind: 'unavailable', reason: 'reference-error' };
  return { kind: 'value', value: JSON.parse(serialized) };
}

export async function computeCaseResults(
  problem: ReferenceProblem,
  runs: CustomCaseRun[]
): Promise<CustomCaseResult[]> {
  const results: CustomCaseResult[] = [];
  for (const run of runs) {
    const expected = await expectedFor(problem, run.input);
    let passed: boolean | null = null;
    if (expected.kind === 'value') {
      passed = run.error ? false : deepEqual(run.actual, expected.value);
    }
    results.push({
      id: run.id,
      input: run.input,
      actual: run.actual,
      error: run.error,
      expected,
      passed,
      logs: run.logs,
      executionTime: run.executionTime,
    });
  }
  return results;
}
