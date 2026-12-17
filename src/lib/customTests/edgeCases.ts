/**
 * AI 边界用例：提示词构造和回复过滤。纯函数，路由只是一层薄包装。
 *
 * 模型只提议输入，期望值永远由本地参考解法算（见 reference.ts），
 * 所以提示词里不放参考解法、也不放用户代码，模型回的 output 一律丢弃。
 */
import type { ChatMessage } from '../server/aiProvider';
import { extractFunctionName } from '../../hooks/useWasmExecutor';
import { MAX_CASE_INPUT_BYTES, normalizeCaseInput, validateCaseInput } from './validate';

export const MAX_EDGE_CASES = 8;
export const MAX_EDGE_CASE_WHY = 80;
const MAX_EXEMPLARS = 5;
// 示例只是格式参考，太长的输入只会占上下文
const MAX_EXEMPLAR_CHARS = 400;
const MAX_EXISTING_IN_PROMPT = 30;

type Localized = string | { en?: string; zh?: string };

export interface EdgeCaseProblem {
  id: string;
  title?: Localized;
  description?: Localized;
  template?: Record<string, string | undefined>;
  tests?: Array<{ input: string; output?: string }>;
}

export interface EdgeCase {
  input: string;
  why: string;
}

export interface EdgeCaseResult {
  cases: EdgeCase[];
  dropped: number;
}

export interface EdgeCasePromptOptions {
  locale?: 'en' | 'zh';
  language?: string;
  existingInputs?: string[];
}

function localized(value: Localized | undefined, locale: 'en' | 'zh'): string {
  if (!value) return '';
  if (typeof value === 'string') return value;
  return value[locale] || value.en || value.zh || '';
}

/** 与 CodeRunner 的 templateKey 一致；找不到对应语言的模板时退回 JS */
function signatureFor(problem: EdgeCaseProblem, language: string | undefined) {
  const templates = problem.template || {};
  if (language === 'python' || language === 'typescript') {
    const own = templates[language];
    if (own) return { template: own, functionName: extractFunctionName(own, language) };
  }
  const js = templates.js || '';
  return { template: js, functionName: extractFunctionName(js, 'javascript') };
}

function pickExemplars(problem: EdgeCaseProblem): string[] {
  const inputs = (problem.tests || []).map((test) => test.input).filter((input) => typeof input === 'string');
  const short = inputs.filter((input) => input.length <= MAX_EXEMPLAR_CHARS);
  if (short.length > 0) return short.slice(0, MAX_EXEMPLARS);
  const shortest = inputs.slice().sort((a, b) => a.length - b.length)[0];
  return shortest ? [shortest] : [];
}

const SYSTEM_PROMPT = `You propose edge-case INPUTS for a coding problem. You return ONLY valid JSON, no text around it.

Exactly this JSON shape:
{"cases":[{"input":"...","why":"short reason"}]}

Hard requirements:
1. At most ${MAX_EDGE_CASES} cases.
2. "input" uses the exact format of the example inputs: the function's arguments as JSON values, comma-separated, in parameter order, with no parameter names. Keep the same number of arguments and the same JSON type at each position as the examples.
3. Each input is at most ${MAX_CASE_INPUT_BYTES} bytes, and small enough to run instantly: no huge n, no long arrays just to stress performance.
4. "why" names the edge it probes, at most ${MAX_EDGE_CASE_WHY} characters.
5. Never include expected outputs, solutions, code or explanations outside "why".
6. Every input must respect the constraints stated in the problem description.
7. Escape special characters in JSON strings properly (quotes as \\", newlines as \\n). Verify the JSON parses before ending the response.`;

export function buildEdgeCaseMessages(
  problem: EdgeCaseProblem,
  { locale = 'en', language, existingInputs = [] }: EdgeCasePromptOptions = {}
): ChatMessage[] {
  const { template, functionName } = signatureFor(problem, language);
  const exemplars = pickExemplars(problem);
  const existing = existingInputs
    .filter((input) => typeof input === 'string' && input.trim() !== '' && input.length <= MAX_CASE_INPUT_BYTES)
    .slice(0, MAX_EXISTING_IN_PROMPT);

  const sections = [
    `Problem: ${localized(problem.title, locale)}`,
    `Description:\n${localized(problem.description, locale)}`,
    `Function: ${functionName}\nTemplate:\n${template}`,
    exemplars.length > 0
      ? `Example inputs (FORMAT reference only: copy the format, do not repeat these values):\n${exemplars.map((input) => `- ${input}`).join('\n')}`
      : '',
    existing.length > 0
      ? `Inputs the learner already has (do not repeat them, even with different spacing):\n${existing.map((input) => `- ${input}`).join('\n')}`
      : '',
    `Propose up to ${MAX_EDGE_CASES} genuine edge cases that a typical first attempt gets wrong: empty or minimum sizes, maximum allowed values at a small size, duplicates, negatives and zero, boundaries, and degenerate structures (single element, all equal, already sorted, cycles or empty lists where the problem allows them). Return only inputs, never outputs.`,
  ];

  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: sections.filter(Boolean).join('\n\n') },
  ];
}

/**
 * 只留下能通过 validateCaseInput 且不重复的输入。
 * 去重对象：学习者已有的输入、题目自带的用例、本次回复里更早的条目（按规范形式比较）。
 */
export function filterEdgeCases(
  problem: EdgeCaseProblem,
  parsed: unknown,
  existingInputs: string[] = []
): EdgeCaseResult {
  const items: unknown[] = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { cases?: unknown }).cases)
      ? (parsed as { cases: unknown[] }).cases
      : [];

  const seen = new Set<string>();
  for (const input of existingInputs) {
    if (typeof input === 'string') seen.add(normalizeCaseInput(input));
  }
  for (const test of problem.tests || []) {
    if (typeof test.input === 'string') seen.add(normalizeCaseInput(test.input));
  }

  const cases: EdgeCase[] = [];
  let dropped = 0;

  for (const item of items) {
    const raw = item && typeof item === 'object' ? (item as { input?: unknown; why?: unknown }) : null;
    const input = typeof raw?.input === 'string' ? raw.input.trim() : null;
    if (
      cases.length >= MAX_EDGE_CASES ||
      input === null ||
      !validateCaseInput(problem, input).ok
    ) {
      dropped += 1;
      continue;
    }

    const key = normalizeCaseInput(input);
    if (seen.has(key)) {
      dropped += 1;
      continue;
    }
    seen.add(key);

    const why = typeof raw?.why === 'string' ? raw.why.trim().slice(0, MAX_EDGE_CASE_WHY) : '';
    cases.push({ input, why });
  }

  return { cases, dropped };
}
