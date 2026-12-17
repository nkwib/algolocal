/**
 * 测试用例面板里不依赖 React 的那部分：用例列表的增删改、AI 用例的追加、
 * 校验失败的说明文字、面板高度偏好。全是纯函数，方便在 node 里测。
 */
import { parseTestInputStrict } from '../../hooks/useWasmExecutor';
import { MAX_CUSTOM_CASES, newCaseId } from './store';
import { MAX_CASE_INPUT_BYTES, normalizeCaseInput, type CaseValidation } from './validate';
import type { CustomCase } from './types';

export type Translate = (key: string, params?: Record<string, string | number>) => string;

export function addCase(cases: CustomCase[], input = '', makeId: () => string = newCaseId): CustomCase[] {
  if (cases.length >= MAX_CUSTOM_CASES) return cases;
  return [...cases, { id: makeId(), input, source: 'user' }];
}

export function removeCase(cases: CustomCase[], id: string): CustomCase[] {
  return cases.filter((c) => c.id !== id);
}

/** 删掉第 removed 个之后该选中哪个：删的是选中项左边的就左移，删的是最后一个就退到新的最后一个 */
export function activeAfterRemove(active: number, removed: number, nextLength: number): number {
  if (nextLength <= 0) return 0;
  const shifted = removed < active ? active - 1 : active;
  return Math.min(Math.max(shifted, 0), nextLength - 1);
}

export function clampActive(active: number, length: number): number {
  if (length <= 0) return 0;
  return Math.min(Math.max(active, 0), length - 1);
}

/**
 * 改了内容的用例就是用户自己的了：AI 徽标和它的理由说的是原来那条输入，留着会误导。
 */
export function updateCaseInput(cases: CustomCase[], id: string, input: string): CustomCase[] {
  return cases.map((c) => {
    if (c.id !== id || c.input === input) return c;
    return { id: c.id, input, source: 'user' };
  });
}

export interface AppendAiResult {
  cases: CustomCase[];
  addedIds: string[];
  duplicates: number;
  overCap: number;
}

export function appendAiCases(
  cases: CustomCase[],
  proposals: Array<{ input: string; why?: string }>,
  makeId: () => string = newCaseId
): AppendAiResult {
  const seen = new Set(cases.map((c) => normalizeCaseInput(c.input)));
  const next = [...cases];
  const addedIds: string[] = [];
  let duplicates = 0;
  let overCap = 0;

  for (const proposal of proposals) {
    const key = normalizeCaseInput(proposal.input);
    if (seen.has(key)) {
      duplicates++;
      continue;
    }
    if (next.length >= MAX_CUSTOM_CASES) {
      overCap++;
      continue;
    }
    seen.add(key);
    const id = makeId();
    const entry: CustomCase = { id, input: proposal.input, source: 'ai' };
    if (proposal.why) entry.why = proposal.why;
    next.push(entry);
    addedIds.push(id);
  }

  return { cases: next, addedIds, duplicates, overCap };
}

type JsonKind = 'array' | 'number' | 'string' | 'boolean' | 'object' | 'null';

function kindOf(value: unknown): JsonKind {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value as JsonKind;
}

function tryParse(input: string | undefined): any[] | null {
  if (input === undefined) return null;
  try {
    return parseTestInputStrict(input);
  } catch {
    return null;
  }
}

/**
 * 把校验失败翻成一句人话。validate.ts 的 detail 是给日志看的英文，
 * 这里按同样的规则重新比一次，拿到能本地化的数字和类型名。
 */
export function describeInvalid(
  problem: { tests?: Array<{ input: string }> },
  input: string,
  validation: CaseValidation,
  t: Translate
): string | null {
  if (validation.ok) return null;
  switch (validation.reason) {
    case 'empty':
      return t('testcase.invalid.empty');
    case 'too-large':
      return t('testcase.invalid.tooLarge', { max: MAX_CASE_INPUT_BYTES });
    case 'parse':
      return t('testcase.invalid.parse');
    case 'arity': {
      const expected = tryParse(problem.tests?.[0]?.input)?.length ?? 0;
      const got = tryParse(input)?.length ?? 0;
      return t('testcase.invalid.arity', { expected, got });
    }
    case 'kind': {
      const expected = tryParse(problem.tests?.[0]?.input) ?? [];
      const got = tryParse(input) ?? [];
      const index = got.findIndex((arg, i) => kindOf(arg) !== kindOf(expected[i]));
      if (index < 0) return t('testcase.invalid.parse');
      return t('testcase.invalid.kind', {
        position: index + 1,
        expected: t(`testcase.kind.${kindOf(expected[index])}`),
        actual: t(`testcase.kind.${kindOf(got[index])}`),
      });
    }
  }
}

export const PANEL_PREFS_KEY = 'testcase-panel-v1';
export const PANEL_MIN_HEIGHT = 120;
export const PANEL_DEFAULT_HEIGHT = 240;
/** 拖动时给编辑器（连同工具条、状态栏）至少留这么高 */
export const EDITOR_RESERVED_HEIGHT = 220;

export interface PanelPrefs {
  height: number;
  collapsed: boolean;
}

export function clampPanelHeight(height: number, containerHeight?: number): number {
  const max = containerHeight ? Math.max(PANEL_MIN_HEIGHT, containerHeight - EDITOR_RESERVED_HEIGHT) : Infinity;
  if (!Number.isFinite(height)) return PANEL_DEFAULT_HEIGHT;
  return Math.round(Math.min(Math.max(height, PANEL_MIN_HEIGHT), max));
}

export function parsePanelPrefs(raw: string | null): PanelPrefs {
  const fallback: PanelPrefs = { height: PANEL_DEFAULT_HEIGHT, collapsed: false };
  if (!raw) return fallback;
  try {
    const data = JSON.parse(raw);
    return {
      height: typeof data?.height === 'number' ? clampPanelHeight(data.height) : fallback.height,
      collapsed: typeof data?.collapsed === 'boolean' ? data.collapsed : fallback.collapsed,
    };
  } catch {
    return fallback;
  }
}
