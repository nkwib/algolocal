/**
 * 算法题的执行核心：不依赖 React，也不依赖 window。
 *
 * 主线程（Worker 不可用时的回退、node 测试）和 problemRunner.worker 跑的是同一份代码，
 * 区别只在运行时（TypeScript 编译器、Pyodide）从哪里加载，由调用方传进来。
 */
import {
  CONSOLE_LIMITS,
  entriesFromPythonOutput,
  type ConsoleCollector,
} from '../consoleCapture';

export const SUPPORTED_LANGUAGES = ['javascript', 'typescript', 'python'];

export type ExecutionOutcome = { result: any; error: string | null; executionTime: number };

/**
 * 使用 Function 构造函数安全执行 JavaScript 代码
 * 比 iframe 更可靠，适用于用户自己编写的代码
 */
export function executeCode(code: string, sandboxConsole?: unknown, traceApi?: unknown): any {
  // 用 Function 构造函数创建一个新的函数作用域。
  // console 和 __trace 都作为形参传进去：用户代码里的 console.* 命中我们的收集器，
  // 插桩产生的 __trace.* 命中记录器 —— 既能捕获，又不会污染全局或在并发运行时串台。
  const fn = new Function('console', '__trace', code);
  return fn(sandboxConsole ?? console, traceApi ?? NOOP_TRACE);
}

/** 没开调试时，插桩调用要有个不做事的落点（正常路径下代码根本没被插桩） */
export const NOOP_TRACE = {
  at: () => undefined,
  enter: () => 0,
  exit: () => undefined,
  step: () => undefined,
};

/**
 * 把用户代码和参数拼成 executeCode 能直接跑的函数体。
 *
 * 单独导出是因为服务端的参考解法要在 worker_threads 里跑：
 * 那边只拿到这段字符串，不需要再带一份执行器。
 */
export function buildJavaScriptProgram(code: string, args: any[], isLinkedListProblem: boolean): string {
  return `
      ${isLinkedListProblem ? `
      function ListNode(val, next) {
        this.val = (val === undefined ? 0 : val);
        this.next = (next === undefined ? null : next);
      }

      function arrayToLinkedList(arr) {
        if (!arr || arr.length === 0) return null;
        var head = new ListNode(arr[0]);
        var current = head;
        for (var i = 1; i < arr.length; i++) {
          current.next = new ListNode(arr[i]);
          current = current.next;
        }
        return head;
      }

      function linkedListToArray(head) {
        var result = [];
        var current = head;
        while (current) {
          result.push(current.val);
          current = current.next;
        }
        return result;
      }
      ` : ''}

      var userExports = null;
      (function() {
        var module = { exports: null };
        ${code}
        userExports = module.exports;
      })();

      if (typeof userExports !== 'function') {
        throw new Error('Must use module.exports = yourFunction to export function');
      }

      var args = ${JSON.stringify(args)};

      ${isLinkedListProblem ? `
      var processedArgs = args.map(function(arg) {
        if (Array.isArray(arg)) {
          return arrayToLinkedList(arg);
        }
        return arg;
      });
      var rawResult = userExports.apply(null, processedArgs);
      return linkedListToArray(rawResult);
      ` : `
      return userExports.apply(null, args);
      `}
    `;
}

/**
 * 执行 JavaScript 代码（使用 Function 构造函数）
 *
 * 这个函数和下面的 parseTestInput / deepEqual 之所以导出，是为了让
 * tests/api/solutions.test.ts 能用**同一段代码**去验证题库里每一份参考实现。
 * 测试里复制一份执行逻辑的话，测的就是那份副本，题库和线上执行器之间的
 * 分歧反而看不见。
 */
export async function executeJavaScript(
  code: string,
  args: any[],
  isLinkedListProblem: boolean = false,
  collector?: ConsoleCollector,
  traceApi?: unknown
): Promise<ExecutionOutcome> {
  const startTime = performance.now();

  try {
    const result = executeCode(buildJavaScriptProgram(code, args, isLinkedListProblem), collector?.console, traceApi);
    return { result, error: null, executionTime: performance.now() - startTime };
  } catch (error: any) {
    return { result: null, error: error.message || String(error), executionTime: performance.now() - startTime };
  }
}

/** 用给定的编译器把 TypeScript 转成 JavaScript */
export function transpileWith(ts: any, code: string): string {
  const result = ts.transpileModule(code, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      strict: false,
      esModuleInterop: true,
      skipLibCheck: true,
      forceConsistentCasingInFileNames: true,
    },
  });
  return result.outputText;
}

/**
 * 把 toJs 之后的 Python 结果整理成和 JSON 期望值同一套形状：
 * dict 转成的 Map 变普通对象；None 在 toJs 里落成 undefined，这里改成 null，
 * 否则显示成 "undefined"，和期望值里的 null 也比不上。
 */
export function convertPythonResult(val: any): any {
  if (val === undefined) return null;
  if (val instanceof Map) {
    const obj: any = {};
    val.forEach((v, k) => {
      obj[k] = convertPythonResult(v);
    });
    return obj;
  }
  if (Array.isArray(val)) {
    return val.map(convertPythonResult);
  }
  return val;
}

/** 在给定的 Pyodide 实例里执行 Python 代码 */
export async function executePythonWith(
  pyodide: any,
  code: string,
  args: any[],
  functionName: string = 'solution',
  collector?: ConsoleCollector
): Promise<ExecutionOutcome> {
  const startTime = performance.now();

  try {
    const argsJson = JSON.stringify(args).replace(/\\/g, '\\\\').replace(/'/g, "\\'");

    const testCode = `
import json
import sys
from io import StringIO

# 重置输出
_stdout_backup = sys.stdout
_stderr_backup = sys.stderr
sys.stdout = StringIO()
sys.stderr = StringIO()

_result = None
_error = None

try:
${code.split('\n').map(line => '    ' + line).join('\n')}

    # 执行测试
    _args = json.loads('${argsJson}')
    if len(_args) == 1:
        _result = ${functionName}(_args[0])
    else:
        _result = ${functionName}(*_args)
except Exception as e:
    _error = str(e)

_stdout_content = sys.stdout.getvalue()
_stderr_content = sys.stderr.getvalue()

sys.stdout = _stdout_backup
sys.stderr = _stderr_backup

{
    "result": _result if _error is None else None,
    "error": _error,
    "stdout": _stdout_content,
    "stderr": _stderr_content
}
    `;

    const output = await pyodide.runPythonAsync(testCode);
    const executionTime = performance.now() - startTime;

    // 将 Python 对象转换为 JS
    const jsOutput = output.toJs ? output.toJs({ dict_converter: Object.fromEntries }) : output;
    // 结果是 PyProxy，不释放的话每跑一次就在 wasm 堆里漏一份
    output.destroy?.();

    // stdout / stderr 一直都被收集着，只是过去没有被读出来，直接丢了。
    if (collector) {
      const { entries, truncated } = entriesFromPythonOutput(jsOutput.stdout || '', jsOutput.stderr || '');
      // 走收集器自己的入口，才会受同一个条数上限约束
      for (const entry of entries) {
        if (collector.entries.length >= CONSOLE_LIMITS.maxEntries) {
          collector.truncated = true;
          break;
        }
        collector.entries.push(entry);
      }
      if (truncated) collector.truncated = true;
    }

    if (jsOutput.error) {
      return { result: null, error: jsOutput.error, executionTime };
    }

    return { result: convertPythonResult(jsOutput.result), error: null, executionTime };
  } catch (error: any) {
    return { result: null, error: error.message || String(error), executionTime: performance.now() - startTime };
  }
}

/**
 * 从模板提取函数名
 */
export function extractFunctionName(template: string, language: string): string {
  switch (language) {
    case 'python': {
      const match = template.match(/def\s+(\w+)\s*\(/);
      return match ? match[1] : 'solution';
    }
    case 'javascript':
    case 'typescript': {
      const match = template.match(/function\s+(\w+)\s*[<(]/) ||
                   template.match(/(\w+)\s*=\s*function/) ||
                   template.match(/(\w+)\s*=\s*[<(]/) ||
                   template.match(/const\s+(\w+)\s*=/);
      return match ? match[1] : 'solution';
    }
    default:
      return 'solution';
  }
}

export function functionNameFor(problem: any, language: string): string {
  const templateKey = language === 'javascript' ? 'js' : language;
  return extractFunctionName(problem.template?.[templateKey] || '', language);
}

/**
 * 严格解析测试输入：任何一段解析不了就抛出。
 *
 * 自定义用例要用它：宽松版本会把写错的输入整个当成一个字符串参数，
 * 用户看到的是一个莫名其妙的运行结果，而不是「输入写错了」。
 */
export function parseTestInputStrict(input: string): any[] {
  if (input.includes(',')) {
    return splitCommaNotInBrackets(input).map(part => JSON.parse(part.trim()));
  }
  return [JSON.parse(input)];
}

/**
 * 解析测试输入
 */
export function parseTestInput(input: string): any[] {
  try {
    return parseTestInputStrict(input);
  } catch {
    return [input];
  }
}

/**
 * 分割逗号但不分割括号内的逗号
 */
function splitCommaNotInBrackets(str: string): string[] {
  const result: string[] = [];
  let current = '';
  let bracketCount = 0;
  let inQuotes = false;
  let quoteChar = '';

  for (let i = 0; i < str.length; i++) {
    const char = str[i];

    if ((char === '"' || char === "'") && str[i - 1] !== '\\') {
      if (!inQuotes) {
        inQuotes = true;
        quoteChar = char;
      } else if (char === quoteChar) {
        inQuotes = false;
        quoteChar = '';
      }
    }

    if (!inQuotes) {
      if (char === '[' || char === '(' || char === '{') {
        bracketCount++;
      } else if (char === ']' || char === ')' || char === '}') {
        bracketCount--;
      }
    }

    if (char === ',' && bracketCount === 0 && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }

  if (current.trim()) {
    result.push(current.trim());
  }

  return result;
}

/**
 * 深度比较两个值
 */
export function deepEqual(a: any, b: any): boolean {
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }

  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    for (const key of keysA) {
      if (!keysB.includes(key) || !deepEqual(a[key], b[key])) return false;
    }
    return true;
  }

  return a === b;
}

/**
 * 性能统计辅助函数
 */
export interface BenchmarkConfig {
  warmupRuns: number;  // 预热运行次数
  measureRuns: number; // 测量运行次数
  discardOutliers: boolean; // 是否排除异常值
}

export const DEFAULT_BENCHMARK_CONFIG: BenchmarkConfig = {
  warmupRuns: 1,      // 1次预热
  measureRuns: 3,     // 3次测量
  discardOutliers: true
};

/**
 * 计算数组的中位数
 */
export function calculateMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * 计算标准差
 */
function calculateStandardDeviation(values: number[], mean: number): number {
  if (values.length <= 1) return 0;
  const squaredDiffs = values.map(v => Math.pow(v - mean, 2));
  const avgSquaredDiff = squaredDiffs.reduce((a, b) => a + b, 0) / values.length;
  return Math.sqrt(avgSquaredDiff);
}

/**
 * 使用 IQR 方法排除异常值
 */
function removeOutliers(values: number[]): number[] {
  if (values.length < 4) return values;

  const sorted = [...values].sort((a, b) => a - b);
  const q1 = sorted[Math.floor(sorted.length * 0.25)];
  const q3 = sorted[Math.floor(sorted.length * 0.75)];
  const iqr = q3 - q1;
  const lowerBound = q1 - 1.5 * iqr;
  const upperBound = q3 + 1.5 * iqr;

  return values.filter(v => v >= lowerBound && v <= upperBound);
}

export interface TimingStats {
  totalExecutionTime: number;
  averageExecutionTime: number;
  medianExecutionTime: number;
  minExecutionTime: number;
  maxExecutionTime: number;
  standardDeviation: number;
  warmupTime: number;
  iterations: number;
}

/**
 * 计算完整的性能统计
 */
export function calculatePerformanceStats(
  times: number[],
  warmupTime: number,
  config: BenchmarkConfig = DEFAULT_BENCHMARK_CONFIG
): TimingStats {
  // 是否排除异常值
  const processedTimes = config.discardOutliers ? removeOutliers(times) : times;

  if (processedTimes.length === 0) {
    return {
      totalExecutionTime: 0,
      averageExecutionTime: 0,
      medianExecutionTime: 0,
      minExecutionTime: 0,
      maxExecutionTime: 0,
      standardDeviation: 0,
      warmupTime: Math.round(warmupTime * 100) / 100,
      iterations: times.length
    };
  }

  const sum = processedTimes.reduce((a, b) => a + b, 0);
  const avg = sum / processedTimes.length;
  const median = calculateMedian(processedTimes);
  const stdDev = calculateStandardDeviation(processedTimes, avg);
  const min = Math.min(...processedTimes);
  const max = Math.max(...processedTimes);

  return {
    totalExecutionTime: Math.round(sum * 100) / 100,
    averageExecutionTime: Math.round(avg * 100) / 100,
    medianExecutionTime: Math.round(median * 100) / 100,
    minExecutionTime: Math.round(min * 100) / 100,
    maxExecutionTime: Math.round(max * 100) / 100,
    standardDeviation: Math.round(stdDev * 100) / 100,
    warmupTime: Math.round(warmupTime * 100) / 100,
    iterations: processedTimes.length
  };
}
