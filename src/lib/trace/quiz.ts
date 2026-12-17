/**
 * 轨迹测验：从录下来的一次运行里挑一个检查点，先让学员预测，再揭晓。
 *
 * 这是 pretesting：先猜再验证，比直接看答案更能把执行模型钉住。
 * 难题是「出一张自动生成、又能确定复现的卷子」：
 *   - 只挑标量变量（数字、布尔、短字符串）。数组/对象/Map 的问答
 *     要么无法判分，要么退化成比对格式，学不到东西。
 *   - 优先挑「相对上一步变了」的变量：常量参数问起来没意义。
 *   - 同一份轨迹永远出同一题；没有随机数，测试才能钉住。
 */
import type { ExecutionTrace, TraceStep } from './types';

export interface TraceQuiz {
  /** 目标步在 trace.steps 里的下标 */
  stepIndex: number;
  line: number;
  fn: string;
  variable: string;
  /** 录制时格式化后的值（见 formatConsoleValue） */
  expected: string;
}

/** 这些名字是运行环境的噪音，不是学员写出来的状态 */
const IGNORED_NAMES = new Set([
  'module', 'exports', 'require', 'console', 'globalThis', 'window', 'process',
  'Math', 'JSON', 'Object', 'Array', 'String', 'Number', 'Boolean', 'Symbol',
  'Promise', 'undefined', 'NaN', 'Infinity',
]);

/**
 * 只看能判分的标量。
 *
 * 值是 formatConsoleValue 的产物：顶层字符串不加引号，所以「像数字」
 * 和「真的是数字」在轨迹里本来就分不开，这里按字符串形态判断即可。
 * 以 [ 或 { 开头的一律当容器排除；这是启发式，宁可少出题也别出无法判分的题。
 * Python 轨迹存的是 repr：元组、<object at 0x…>、Node(val=1) 这类同样敲不出来。
 */
const UNTYPEABLE_PATTERNS: RegExp[] = [
  /^[[{(<]/, // 数组、对象、元组、<Node object at 0x...>
  /^[\w$.]+\(/, // Set(1) {...}、Map(...)、Symbol(x)、Node(val=1)、deque([...])
  /^[\w$]+ \{/, // class 实例：ListNode { val: 1, ... }
];
const UNTYPEABLE_VALUES = new Set([
  'NaN', 'Infinity', '-Infinity', 'null', 'undefined',
  'None', 'nan', 'inf', '-inf', 'Ellipsis',
]);

function isScalarValue(value: string): boolean {
  if (!value) return false;
  if (value.length > 40) return false;
  if (value.includes('\n')) return false;
  if (UNTYPEABLE_VALUES.has(value)) return false;
  return !UNTYPEABLE_PATTERNS.some((pattern) => pattern.test(value));
}

function isEligibleName(name: string): boolean {
  return Boolean(name) && !IGNORED_NAMES.has(name);
}

/** 该变量相对上一步变了没有；上一步不在同一函数里时视为「变了」。 */
function changedSincePrevious(steps: TraceStep[], index: number, variable: string, value: string): boolean {
  const step = steps[index];
  const previous = steps[index - 1];
  if (previous.fn !== step.fn) return true;
  const before = previous.vars.find((item) => item.name === variable);
  return before === undefined || before.value !== value;
}

/**
 * 出一道题。没有合格的检查点时返回 null。
 *
 * 选择规则（确定性）：
 *   1. 从第 3 步开始找，跳过开头还没进入状态的两步；
 *   2. 只考虑标量变量；
 *   3. 取「最后一个相对上一步变了的候选」；
 *      全都不是变化过的（比如全程常量），退回到最后一个候选。
 */
export function pickTraceQuiz(trace: ExecutionTrace): TraceQuiz | null {
  const steps = trace.steps;
  if (steps.length < 3) return null;

  let changedCandidate: TraceQuiz | null = null;
  let fallbackCandidate: TraceQuiz | null = null;

  for (let index = 2; index < steps.length; index += 1) {
    const step = steps[index];
    for (const variable of step.vars) {
      if (!isEligibleName(variable.name) || !isScalarValue(variable.value)) continue;
      const candidate: TraceQuiz = {
        stepIndex: index,
        line: step.line,
        fn: step.fn,
        variable: variable.name,
        expected: variable.value,
      };
      fallbackCandidate = candidate;
      if (changedSincePrevious(steps, index, variable.name, variable.value)) {
        changedCandidate = candidate;
      }
    }
  }

  return changedCandidate ?? fallbackCandidate;
}

function stripSurroundingQuotes(text: string): string {
  const match = text.match(/^(['"])(.*)\1$/s);
  return match ? match[2] : text;
}

/**
 * 判分。
 *
 * - 期望值是数字时按数值比较（1.50 与 1.5 等价）；
 * - true/false 不区分大小写；
 * - 字符串允许带或不带引号（真实值也可能是 '42' 这样的字符串，无法区分，
 *   两边都按同一规则归一化就好）。
 */
export function checkTraceQuizAnswer(expected: string, raw: string): boolean {
  const given = String(raw ?? '').trim();
  const target = String(expected ?? '').trim();
  if (!given) return false;

  if (/^-?\d+(\.\d+)?$/.test(target)) {
    if (!/^-?\d+(\.\d+)?$/.test(given)) return false;
    return Number(given) === Number(target);
  }

  // JS 录的是 true/false，Python 录的是 True/False
  const targetLower = target.toLowerCase();
  if (targetLower === 'true' || targetLower === 'false') {
    return given.toLowerCase() === targetLower;
  }

  return stripSurroundingQuotes(given) === stripSurroundingQuotes(target);
}

/**
 * 未作答时要遮住的变量名；不用遮返回 null。
 *
 * 遮住的是测验所在函数的每一步，而不只是测验那一步：
 * 同一个值往往在前后几步里原样出现（循环结束后不再变、或者早就是这个值），
 * 只遮一步等于没遮。
 */
export function quizMaskedVariable(
  quiz: TraceQuiz | null,
  step: TraceStep | undefined,
  answered: boolean
): string | null {
  if (!quiz || answered || !step) return null;
  return step.fn === quiz.fn ? quiz.variable : null;
}
