/**
 * 每道题的自定义用例，存在 localStorage。
 *
 * 写法照搬 problemDrafts：SSR 下什么都不做，损坏的 JSON 当作空，配额错误吞掉。
 * 第一次打开时用题目的前两条用例做种子，并立即落盘：
 * 之后用户把它们删光，也不会在下次打开时又冒出来。
 */
import type { CustomCase } from './types';

const KEY_PREFIX = 'custom-tests-v1:';
export const MAX_CUSTOM_CASES = 20;
const SEED_COUNT = 2;
const SOURCES: ReadonlyArray<CustomCase['source']> = ['seed', 'user', 'ai'];

function storageKey(problemId: string): string {
  return `${KEY_PREFIX}${problemId}`;
}

function sanitize(raw: unknown): CustomCase[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const cases: CustomCase[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const { id, input, source, why } = entry as Record<string, unknown>;
    if (typeof id !== 'string' || !id || seen.has(id)) continue;
    if (typeof input !== 'string') continue;
    if (!SOURCES.includes(source as CustomCase['source'])) continue;
    seen.add(id);
    const clean: CustomCase = { id, input, source: source as CustomCase['source'] };
    if (typeof why === 'string' && why) clean.why = why;
    cases.push(clean);
    if (cases.length >= MAX_CUSTOM_CASES) break;
  }
  return cases;
}

export function newCaseId(): string {
  return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function saveCustomCases(problemId: string, cases: CustomCase[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(storageKey(problemId), JSON.stringify(sanitize(cases)));
  } catch {
    // 隐私模式或配额满了，忽略即可
  }
}

export function loadCustomCases(problem: { id: string; tests?: Array<{ input: string }> }): CustomCase[] {
  if (typeof window === 'undefined') return [];

  let raw: string | null;
  try {
    raw = window.localStorage.getItem(storageKey(problem.id));
  } catch {
    return [];
  }

  if (raw === null) {
    const seeded: CustomCase[] = (problem.tests ?? [])
      .slice(0, SEED_COUNT)
      .map((test) => ({ id: newCaseId(), input: test.input, source: 'seed' }));
    saveCustomCases(problem.id, seeded);
    return seeded;
  }

  try {
    return sanitize(JSON.parse(raw));
  } catch {
    return [];
  }
}
