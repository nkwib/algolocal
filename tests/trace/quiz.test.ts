/**
 * 轨迹测验的单元测试。
 *
 * 出题必须确定性（同一份轨迹永远同一题），判分必须接受人正常会敲的写法。
 * 这两个性质任一被破坏，统计页的 pretesting 就没法用。
 */
import { checkTraceQuizAnswer, pickTraceQuiz, quizMaskedVariable } from '../../src/lib/trace/quiz';
import type { ExecutionTrace, TraceStep, TraceVariable } from '../../src/lib/trace/types';

function step(
  index: number,
  vars: Array<[string, string]>,
  overrides: Partial<TraceStep> = {}
): TraceStep {
  return {
    line: index + 1,
    depth: 1,
    fn: 'solve',
    vars: vars.map(([name, value]): TraceVariable => ({ name, value })),
    stack: ['(top level)', 'solve'],
    ...overrides,
  };
}

function traceOf(steps: TraceStep[]): ExecutionTrace {
  return { steps, droppedSteps: 0, truncated: false, completed: true };
}

describe('pickTraceQuiz', () => {
  test('空轨迹和太短的轨迹不出题', () => {
    expect(pickTraceQuiz(traceOf([]))).toBeNull();
    expect(pickTraceQuiz(traceOf([step(0, [['i', '0']]), step(1, [['i', '1']])]))).toBeNull();
  });

  test('挑最后一个相对上一步变了的标量变量', () => {
    const trace = traceOf([
      step(0, [['nums', '[2, 7]'], ['i', '0']]),
      step(1, [['nums', '[2, 7]'], ['i', '0']]),
      step(2, [['nums', '[2, 7]'], ['i', '1']]),
      step(3, [['nums', '[2, 7]'], ['i', '2']]),
      step(4, [['nums', '[2, 7]'], ['i', '1'], ['found', 'true']]),
    ]);
    const quiz = pickTraceQuiz(trace);
    expect(quiz).toMatchObject({ stepIndex: 4, variable: 'found', expected: 'true', line: 5, fn: 'solve' });
  });

  test('常量参数不会被选中，除非整条轨迹只有常量', () => {
    const changing = traceOf([
      step(0, [['target', '9'], ['i', '0']]),
      step(1, [['target', '9'], ['i', '1']]),
      step(2, [['target', '9'], ['i', '2']]),
    ]);
    expect(pickTraceQuiz(changing)).toMatchObject({ variable: 'i', expected: '2' });

    const constant = traceOf([
      step(0, [['target', '9']]),
      step(1, [['target', '9']]),
      step(2, [['target', '9']]),
    ]);
    expect(pickTraceQuiz(constant)).toMatchObject({ variable: 'target', expected: '9', stepIndex: 2 });
  });

  test('排除容器、长值、多行、NaN/null 和环境变量名', () => {
    const trace = traceOf([
      step(0, [['nums', '[2, 7]'], ['seen', '{ a: 1 }'], ['label', 'x'.repeat(60)], ['module', '1']]),
      step(1, [['nums', '[2, 7]'], ['seen', 'Set(1) { 2 }'], ['nan', 'NaN'], ['nul', 'null']]),
      step(2, [['nums', '[2, 7]'], ['seen', 'Map(1) { 2 => 0 }'], ['text', 'line1\nline2']]),
    ]);
    expect(pickTraceQuiz(trace)).toBeNull();
  });

  test('排除敲不出来的值：class 实例、Python repr、元组、None', () => {
    const trace = traceOf([
      step(0, [['node', 'ListNode { val: 1, next: null }'], ['py', '<__main__.Node object at 0x10>']]),
      step(1, [['pair', '(1, 2)'], ['none', 'None'], ['dc', 'Node(val=1, next=None)']]),
      step(2, [['sym', 'Symbol(x)'], ['dq', 'deque([1, 2])'], ['inf', 'inf']]),
    ]);
    expect(pickTraceQuiz(trace)).toBeNull();
  });

  test('同一份轨迹永远出同一题', () => {
    const build = () =>
      traceOf([
        step(0, [['a', '1'], ['b', '2']]),
        step(1, [['a', '2'], ['b', '2']]),
        step(2, [['a', '3'], ['b', '2']]),
      ]);
    const first = pickTraceQuiz(build());
    const second = pickTraceQuiz(build());
    expect(first).toEqual(second);
    expect(first).toMatchObject({ variable: 'a', expected: '3' });
  });

  test('换了函数的第一步，参数视为变化（进入调用的检查点）', () => {
    const trace = traceOf([
      step(0, [['x', '1']]),
      step(1, [['x', '1']]),
      step(2, [['x', '1']], { fn: 'inner' }),
    ]);
    expect(pickTraceQuiz(trace)).toMatchObject({ stepIndex: 2, fn: 'inner', variable: 'x' });
  });
});

describe('checkTraceQuizAnswer', () => {
  test('数字按数值比较', () => {
    expect(checkTraceQuizAnswer('42', ' 42 ')).toBe(true);
    expect(checkTraceQuizAnswer('1.5', '1.50')).toBe(true);
    expect(checkTraceQuizAnswer('42', '42.0')).toBe(true);
    expect(checkTraceQuizAnswer('-3', '-3')).toBe(true);
    expect(checkTraceQuizAnswer('42', '43')).toBe(false);
    expect(checkTraceQuizAnswer('42', 'forty-two')).toBe(false);
    expect(checkTraceQuizAnswer('0', '')).toBe(false);
  });

  test('布尔不区分大小写', () => {
    expect(checkTraceQuizAnswer('true', 'TRUE')).toBe(true);
    // Python 轨迹录的是 True / False
    expect(checkTraceQuizAnswer('True', 'true')).toBe(true);
    expect(checkTraceQuizAnswer('False', 'false')).toBe(true);
    expect(checkTraceQuizAnswer('True', 'false')).toBe(false);
    expect(checkTraceQuizAnswer('false', 'False')).toBe(true);
    expect(checkTraceQuizAnswer('true', 'false')).toBe(false);
  });

  test('字符串允许带或不带引号', () => {
    expect(checkTraceQuizAnswer('hello', 'hello')).toBe(true);
    expect(checkTraceQuizAnswer('hello', ' hello ')).toBe(true);
    expect(checkTraceQuizAnswer('hello', '"hello"')).toBe(true);
    expect(checkTraceQuizAnswer('hello', "'hello'")).toBe(true);
    expect(checkTraceQuizAnswer('hello', 'world')).toBe(false);
  });

  test('两个字的字符串不会被误当成数字', () => {
    expect(checkTraceQuizAnswer('01a', '01a')).toBe(true);
    expect(checkTraceQuizAnswer('01a', '1')).toBe(false);
  });
});

describe('quizMaskedVariable', () => {
  const steps = [
    step(0, [['total', '0']]),
    step(1, [['total', '6']]),
    step(2, [['total', '6']]),
    step(3, [['total', '6']]),
    step(4, [['x', '1']], { fn: 'helper' }),
  ];
  const quiz = { stepIndex: 2, line: 3, fn: 'solve', variable: 'total', expected: '6' };

  test('未作答时，测验所在函数的每一步都遮住（前后步骤可能是同一个值）', () => {
    expect(quizMaskedVariable(quiz, steps[1], false)).toBe('total');
    expect(quizMaskedVariable(quiz, steps[2], false)).toBe('total');
    expect(quizMaskedVariable(quiz, steps[3], false)).toBe('total');
  });

  test('别的函数、作答之后、没有测验时都不遮', () => {
    expect(quizMaskedVariable(quiz, steps[4], false)).toBeNull();
    expect(quizMaskedVariable(quiz, steps[3], true)).toBeNull();
    expect(quizMaskedVariable(null, steps[3], false)).toBeNull();
  });
});
