/**
 * 自定义用例输入的校验。界面、AI 出题接口、加入正式用例接口共用这一份，
 * 所以必须是纯函数，服务端也能跑。
 *
 * 形状以 problem.tests[0] 为准：参数个数和每个位置的 JSON 类型都要对上。
 * 个别题目把所有参数包成一个数组（如 minimum-spanning-tree-with-odd-degree-constraint），
 * 跟着它自己的用例走，才不会出现「界面能跑、加进题库却和其它用例不一致」。
 */
import { parseTestInputStrict } from '../../hooks/useWasmExecutor';

export const MAX_CASE_INPUT_BYTES = 4096;

type JsonKind = 'array' | 'number' | 'string' | 'boolean' | 'object' | 'null';

export type CaseValidation =
  | { ok: true; args: any[] }
  | { ok: false; reason: 'empty' | 'too-large' | 'parse' | 'arity' | 'kind'; detail?: string };

function kindOf(value: unknown): JsonKind {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value as JsonKind;
}

function referenceKinds(problem: { tests?: Array<{ input: string }> }): JsonKind[] | null {
  const first = problem.tests?.[0];
  if (!first) return null;
  try {
    return parseTestInputStrict(first.input).map(kindOf);
  } catch {
    return null;
  }
}

export function validateCaseInput(
  problem: { tests?: Array<{ input: string }> },
  input: string
): CaseValidation {
  if (input.trim() === '') return { ok: false, reason: 'empty' };

  const bytes = new TextEncoder().encode(input).length;
  if (bytes > MAX_CASE_INPUT_BYTES) {
    return { ok: false, reason: 'too-large', detail: `${bytes} > ${MAX_CASE_INPUT_BYTES} bytes` };
  }

  let args: any[];
  try {
    args = parseTestInputStrict(input);
  } catch (error: any) {
    return { ok: false, reason: 'parse', detail: error?.message || String(error) };
  }

  const expected = referenceKinds(problem);
  if (!expected) return { ok: true, args };

  if (args.length !== expected.length) {
    return { ok: false, reason: 'arity', detail: `expected ${expected.length} argument(s), got ${args.length}` };
  }

  for (let i = 0; i < args.length; i++) {
    const actual = kindOf(args[i]);
    if (actual !== expected[i]) {
      return { ok: false, reason: 'kind', detail: `argument ${i + 1}: expected ${expected[i]}, got ${actual}` };
    }
  }

  return { ok: true, args };
}

/** 去重用的规范形式：空白、数字写法不同但值相同的输入视为同一条 */
export function normalizeCaseInput(input: string): string {
  try {
    return parseTestInputStrict(input).map((arg) => JSON.stringify(arg)).join(',');
  } catch {
    return input.trim();
  }
}
