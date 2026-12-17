/**
 * 一次执行任务（job）的处理逻辑。
 *
 * problemRunner.worker 收到的每条消息都交给 runProblemJob；Worker 不可用时，
 * 主线程用同一个函数直接跑。所以这里不碰 self / window，运行时由调用方注入，
 * 进度通过 emit 往外报（Worker 里就是 postMessage）。
 */
import { createConsoleCollector, entriesFromPythonOutput, type ConsoleLogEntry } from '../consoleCapture';
import { instrumentSource } from '../trace/instrument';
import { buildPythonTraceProgram } from '../trace/pythonTrace';
import { createTraceRecorder } from '../trace/recorder';
import { emptyTrace, type Breakpoint, type ExecutionTrace } from '../trace/types';
import {
  convertPythonResult,
  DEFAULT_BENCHMARK_CONFIG,
  deepEqual,
  executeJavaScript,
  executePythonWith,
  parseTestInput,
  parseTestInputStrict,
  transpileWith,
  type ExecutionOutcome,
} from './core';

export type RuntimeName = 'typescript' | 'python';

interface JobBase {
  language: string;
  code: string;
  /** 原始输入字符串，在执行的地方解析（和主线程过去的行为一致） */
  input: string;
  /** 自定义输入用严格解析：写错了就报错，而不是被当成一个字符串参数 */
  strictInput: boolean;
  isLinkedList: boolean;
  functionName: string;
}

/** 跑一次，不做基准测试（自定义用例、参考解法） */
export interface RunJob extends JobBase {
  kind: 'run';
}

/** 正式用例：1 次预热 + 3 次测量，并在执行的地方比对期望值 */
export interface BenchmarkJob extends JobBase {
  kind: 'benchmark';
  expected: unknown;
}

export interface TraceJob extends JobBase {
  kind: 'trace';
  breakpoints: Breakpoint[];
}

/** 只加载运行时，让第一次运行不用等 */
export interface PreloadJob {
  kind: 'preload';
  language: string;
}

export type ProblemJob = RunJob | BenchmarkJob | TraceJob | PreloadJob;

export interface RunJobResult {
  result: unknown;
  error: string | null;
  executionTime: number;
  logs: ConsoleLogEntry[];
  logsTruncated: boolean;
}

export interface BenchmarkJobResult {
  result: unknown;
  error: string | null;
  passed: boolean;
  times: number[];
  warmupTime: number;
  logs: ConsoleLogEntry[];
  logsTruncated: boolean;
}

export interface TraceJobResult {
  trace: ExecutionTrace;
  result: unknown;
  error: string | null;
  logs: ConsoleLogEntry[];
}

export interface PreloadJobResult {
  error: string | null;
}

export type JobResultFor<J extends ProblemJob> = J extends RunJob
  ? RunJobResult
  : J extends BenchmarkJob
    ? BenchmarkJobResult
    : J extends TraceJob
      ? TraceJobResult
      : PreloadJobResult;

export type JobResult = RunJobResult | BenchmarkJobResult | TraceJobResult | PreloadJobResult;

/**
 * 执行过程中往外报的事件。
 *
 * running 在每一次运行用户代码之前发：看门狗按「每次运行」计时，
 * 加载运行时的时间不算进去（loading / loaded 期间用的是宽松得多的加载时限）。
 */
export type JobEvent =
  | { type: 'loading'; runtime: RuntimeName }
  | { type: 'loaded'; runtime: RuntimeName; error?: string }
  | { type: 'running' }
  | { type: 'partial'; trace: ExecutionTrace };

export type EmitJobEvent = (event: JobEvent) => void;

export interface RuntimeLoader<T = any> {
  loaded(): boolean;
  load(): Promise<T>;
}

export interface RuntimeLoaders {
  typescript: RuntimeLoader;
  python: RuntimeLoader;
}

/** 只加载一次；失败了不缓存，下次还能重试 */
export function createCachedLoader<T>(load: () => Promise<T>): RuntimeLoader<T> {
  let value: T | undefined;
  let pending: Promise<T> | null = null;
  return {
    loaded: () => value !== undefined,
    load() {
      if (value !== undefined) return Promise.resolve(value);
      if (!pending) {
        pending = load().then(
          (loaded) => {
            value = loaded;
            return loaded;
          },
          (error) => {
            pending = null;
            throw error;
          }
        );
      }
      return pending;
    },
  };
}

async function acquire(runtime: RuntimeName, loaders: RuntimeLoaders, emit: EmitJobEvent): Promise<any> {
  const loader = loaders[runtime];
  if (loader.loaded()) return loader.load();
  emit({ type: 'loading', runtime });
  try {
    const value = await loader.load();
    emit({ type: 'loaded', runtime });
    return value;
  } catch (error: any) {
    emit({ type: 'loaded', runtime, error: error?.message || String(error) });
    throw error;
  }
}

function messageOf(error: any): string {
  return error?.message || String(error);
}

/** 解法是 async 的话结果是 Promise；Promise 过不了 Worker 边界，在这里等它完成 */
async function settle(outcome: ExecutionOutcome): Promise<ExecutionOutcome> {
  const value = outcome.result;
  if (outcome.error || !value || typeof value.then !== 'function') return outcome;
  try {
    return { ...outcome, result: await value };
  } catch (error) {
    return { ...outcome, result: null, error: messageOf(error) };
  }
}

/**
 * 按语言准备一个「给参数就跑一次」的函数。
 *
 * TypeScript 只在这里转译一次：基准测试要跑四遍，过去每遍都重新转译，
 * 测出来的时间里一大半是编译器。
 */
async function prepareRunner(
  job: JobBase,
  loaders: RuntimeLoaders,
  emit: EmitJobEvent
): Promise<(args: any[], collector: ReturnType<typeof createConsoleCollector>) => Promise<ExecutionOutcome>> {
  const { language, isLinkedList, functionName } = job;
  if (language === 'javascript') {
    return (args, collector) => executeJavaScript(job.code, args, isLinkedList, collector);
  }
  if (language === 'typescript') {
    const ts = await acquire('typescript', loaders, emit);
    let js: string;
    try {
      js = transpileWith(ts, job.code);
    } catch (error) {
      throw new Error(`TypeScript Error: ${messageOf(error)}`);
    }
    return (args, collector) => executeJavaScript(js, args, isLinkedList, collector);
  }
  if (language === 'python') {
    const pyodide = await acquire('python', loaders, emit);
    return (args, collector) => executePythonWith(pyodide, job.code, args, functionName, collector);
  }
  throw new Error(`Unsupported language: ${language}`);
}

function parseInput(job: JobBase): any[] {
  if (!job.strictInput) return parseTestInput(job.input);
  try {
    return parseTestInputStrict(job.input);
  } catch (error) {
    throw new InvalidInputError(`Invalid input: ${messageOf(error)}`);
  }
}

class InvalidInputError extends Error {}

async function runOnce(job: RunJob, loaders: RuntimeLoaders, emit: EmitJobEvent): Promise<RunJobResult> {
  const collector = createConsoleCollector('user');
  const failed = (error: string): RunJobResult => ({
    result: null,
    error,
    executionTime: 0,
    logs: collector.entries,
    logsTruncated: collector.truncated,
  });

  let args: any[];
  try {
    args = parseInput(job);
  } catch (error) {
    return failed(messageOf(error));
  }

  let execute;
  try {
    execute = await prepareRunner(job, loaders, emit);
  } catch (error) {
    return failed(messageOf(error));
  }

  emit({ type: 'running' });
  const outcome = await settle(await execute(args, collector));
  return {
    result: outcome.error ? null : outcome.result,
    error: outcome.error,
    executionTime: Math.round(outcome.executionTime * 100) / 100,
    logs: collector.entries,
    logsTruncated: collector.truncated,
  };
}

async function benchmark(job: BenchmarkJob, loaders: RuntimeLoaders, emit: EmitJobEvent): Promise<BenchmarkJobResult> {
  // 每条用例一个收集器，日志才能和用例对上号
  const collector = createConsoleCollector('user');
  const finish = (partial: Omit<BenchmarkJobResult, 'logs' | 'logsTruncated' | 'passed'>): BenchmarkJobResult => ({
    ...partial,
    passed: !partial.error && deepEqual(partial.result, job.expected),
    logs: collector.entries,
    logsTruncated: collector.truncated,
  });

  let execute;
  try {
    execute = await prepareRunner(job, loaders, emit);
  } catch (error) {
    return finish({ result: null, error: messageOf(error), times: [], warmupTime: 0 });
  }

  const { warmupRuns, measureRuns } = DEFAULT_BENCHMARK_CONFIG;
  let warmupTime = 0;
  const times: number[] = [];
  let last: ExecutionOutcome = { result: null, error: null, executionTime: 0 };

  for (let run = 0; run < warmupRuns + measureRuns; run++) {
    const warmup = run < warmupRuns;
    // 每次都重新解析参数：链表等题目会就地修改参数
    const args = parseInput(job);
    // 基准测试把同一段代码跑 4 次；全部收集的话每条日志会重复四遍，所以只留第一次的输出。
    // 后几次同样注入替身 console（保证四次运行行为一致），只是输出丢进一次性收集器。
    const runCollector = run === 0 ? collector : createConsoleCollector('user');
    emit({ type: 'running' });
    last = await settle(await execute(args, runCollector));

    if (warmup) warmupTime += last.executionTime;
    else times.push(last.executionTime);

    if (last.error) {
      // 预热阶段出错：只有预热这一次的时间
      return finish({ result: last.result, error: last.error, times: warmup ? [last.executionTime] : times, warmupTime });
    }
  }

  return finish({ result: last.result, error: null, times, warmupTime });
}

/** 调试录制时，每隔多久把已录到的轨迹往外报一次（超时被杀时至少还能看到这些步） */
const PARTIAL_TRACE_INTERVAL_MS = 250;

async function traceJs(job: TraceJob, args: any[], loaders: RuntimeLoaders, emit: EmitJobEvent): Promise<TraceJobResult> {
  const collector = createConsoleCollector('user');
  // 插桩要用 TypeScript 的 AST，JS 题也一样
  const ts = await acquire('typescript', loaders, emit);
  const recorder = createTraceRecorder('(top level)', job.breakpoints);
  let instrumented: string;
  try {
    instrumented = instrumentSource(ts, job.code);
  } catch (error) {
    return {
      trace: { ...emptyTrace(), error: `Could not instrument the code: ${messageOf(error)}` },
      result: null,
      error: messageOf(error),
      logs: [],
    };
  }

  // 死循环时记录器很快就录满，之后只计数；定期把快照报出去，被杀之前录到的步就不会丢
  const step = recorder.api.step;
  let calls = 0;
  let lastEmit = Date.now();
  let emittedSteps = 0;
  recorder.api.step = (...stepArgs: Parameters<typeof step>) => {
    step(...stepArgs);
    if ((++calls & 63) !== 0) return;
    const now = Date.now();
    if (now - lastEmit < PARTIAL_TRACE_INTERVAL_MS || recorder.trace.steps.length === emittedSteps) return;
    lastEmit = now;
    emittedSteps = recorder.trace.steps.length;
    emit({ type: 'partial', trace: recorder.trace });
  };

  emit({ type: 'running' });
  // instrumentSource 已经把 TS 转成 JS 了，所以这里统一走 JS 路径。
  // async 解法要等它完成再读轨迹，否则拿到的是函数体才跑了一半的快照。
  const outcome = await settle(await executeJavaScript(instrumented, args, job.isLinkedList, collector, recorder.api));

  recorder.trace.completed = !outcome.error;
  if (outcome.error) recorder.trace.error = outcome.error;
  return { trace: recorder.trace, result: outcome.result, error: outcome.error, logs: collector.entries };
}

/** Python 走 sys.settrace，不插桩 */
async function tracePython(job: TraceJob, args: any[], loaders: RuntimeLoaders, emit: EmitJobEvent): Promise<TraceJobResult> {
  const collector = createConsoleCollector('user');
  try {
    const pyodide = await acquire('python', loaders, emit);
    const program = buildPythonTraceProgram(job.code, job.functionName, JSON.stringify(args), job.breakpoints);
    emit({ type: 'running' });
    const output = await pyodide.runPythonAsync(program);
    const js = output?.toJs ? output.toJs({ dict_converter: Object.fromEntries }) : output;
    output?.destroy?.();

    const { entries, truncated } = entriesFromPythonOutput(js.stdout || '', js.stderr || '');
    collector.entries.push(...entries);
    if (truncated) collector.truncated = true;

    let trace: ExecutionTrace = emptyTrace();
    try {
      trace = JSON.parse(js.trace);
    } catch {
      trace = { ...emptyTrace(), error: 'Could not read the trace back from Python' };
    }

    return { trace, result: convertPythonResult(js.result), error: js.error || null, logs: collector.entries };
  } catch (error) {
    return {
      trace: { ...emptyTrace(), error: messageOf(error) },
      result: null,
      error: messageOf(error),
      logs: collector.entries,
    };
  }
}

async function trace(job: TraceJob, loaders: RuntimeLoaders, emit: EmitJobEvent): Promise<TraceJobResult> {
  let args: any[];
  try {
    args = parseInput(job);
  } catch (error) {
    const message = messageOf(error);
    return { trace: { ...emptyTrace(), error: message }, result: null, error: message, logs: [] };
  }
  if (job.language === 'python') return tracePython(job, args, loaders, emit);
  try {
    return await traceJs(job, args, loaders, emit);
  } catch (error) {
    const message = messageOf(error);
    return { trace: { ...emptyTrace(), error: message }, result: null, error: message, logs: [] };
  }
}

async function preload(job: PreloadJob, loaders: RuntimeLoaders, emit: EmitJobEvent): Promise<PreloadJobResult> {
  const runtime: RuntimeName | null =
    job.language === 'typescript' ? 'typescript' : job.language === 'python' ? 'python' : null;
  if (!runtime) return { error: null };
  try {
    await acquire(runtime, loaders, emit);
    return { error: null };
  } catch (error) {
    return { error: messageOf(error) };
  }
}

export async function runProblemJob<J extends ProblemJob>(
  job: J,
  loaders: RuntimeLoaders,
  emit: EmitJobEvent
): Promise<JobResultFor<J>> {
  const task = job as ProblemJob;
  switch (task.kind) {
    case 'run':
      return (await runOnce(task, loaders, emit)) as JobResultFor<J>;
    case 'benchmark':
      return (await benchmark(task, loaders, emit)) as JobResultFor<J>;
    case 'trace':
      return (await trace(task, loaders, emit)) as JobResultFor<J>;
    case 'preload':
      return (await preload(task, loaders, emit)) as JobResultFor<J>;
  }
}

/**
 * 把结果改写成能被结构化克隆的形状。
 *
 * 只在 postMessage 抛 DataCloneError 时才用（常见的数组、数字、对象直接就能过）。
 * 函数、Symbol、PyProxy 这些过不了边界的东西换成可读的字符串，
 * 类实例变成只带自有属性的普通对象 —— deepEqual 本来也只看 Object.keys。
 */
export function toCloneable(value: unknown, seen = new WeakMap<object, unknown>()): unknown {
  if (value === null || value === undefined) return value;
  const type = typeof value;
  if (type === 'string' || type === 'number' || type === 'boolean' || type === 'bigint') return value;
  if (type === 'symbol') return String(value);
  if (type === 'function') {
    const name = (value as { name?: string }).name;
    return name ? `[Function: ${name}]` : '[Function]';
  }

  const object = value as Record<string, unknown>;
  if (seen.has(object)) return seen.get(object);
  // PyProxy：Python 里转不成 JS 的对象
  if (typeof object.toJs === 'function' && typeof object.destroy === 'function') {
    try {
      return String(object);
    } catch {
      return '[PyProxy]';
    }
  }
  if (value instanceof Date || value instanceof RegExp) return value;
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    seen.set(object, out);
    for (const item of value) out.push(toCloneable(item, seen));
    return out;
  }
  if (value instanceof Map) {
    const out = new Map();
    seen.set(object, out);
    value.forEach((v, k) => out.set(toCloneable(k, seen), toCloneable(v, seen)));
    return out;
  }
  if (value instanceof Set) {
    const out = new Set();
    seen.set(object, out);
    value.forEach((v) => out.add(toCloneable(v, seen)));
    return out;
  }
  const out: Record<string, unknown> = {};
  seen.set(object, out);
  for (const key of Object.keys(object)) out[key] = toCloneable(object[key], seen);
  return out;
}

/** 主线程发给 Worker 的消息 */
export interface WorkerRequest {
  id: number;
  job: ProblemJob;
}

/**
 * Worker 发回主线程的消息。
 *
 * ready 在脚本加载完就发：收到它之前出的错算 Worker 起不来（回退主线程），
 * 之后出的错只可能是用户代码里没被接住的异步异常，不能因此在主线程重跑。
 */
export type WorkerMessage =
  | { type: 'ready' }
  | ({ id: number } & JobEvent)
  | { id: number; type: 'done'; result: JobResult }
  | { id: number; type: 'failed'; error: string };
