/**
 * 主线程这一侧：把算法题的执行交给可被 terminate 的 Worker，并且给每次运行配一个看门狗。
 *
 * - job 串行执行：同一时间 Worker 里只跑一个，看门狗才知道该算谁的时间；
 * - 每次运行用户代码之前 Worker 会报 running，看门狗按「每次运行」计时
 *   （基准测试的四次运行各算各的）；
 * - 加载 Pyodide / TypeScript 编译器期间用宽松得多的加载时限，加载慢不算超时；
 * - 超时就 terminate，下一个 job 用新 Worker（运行时也要重新加载）；
 * - 没有 Worker（SSR、jest）或 Worker 起不来时，回退到主线程直接跑。
 */
import type { ReferenceExecutor } from '../customTests/reference';
import type { ExecutionTrace } from '../trace/types';
import { mainThreadLoaders } from './mainThreadRuntimes';
import {
  runProblemJob,
  type EmitJobEvent,
  type JobEvent,
  type JobResult,
  type JobResultFor,
  type ProblemJob,
  type RuntimeName,
  type WorkerMessage,
  type WorkerRequest,
} from './jobs';

/** 每次运行用户代码的时限 */
export const RUN_TIMEOUT_MS = 2000;
/** 调试录制慢得多（插桩 / sys.settrace），单独给一个时限 */
export const TRACE_TIMEOUT_MS = 5000;
/** Worker 启动和运行时加载的时限：Pyodide 第一次加载要编译十几 MB 的 wasm */
export const LOAD_TIMEOUT_MS = 60_000;

export function timeLimitMessage(limitMs: number): string {
  return `Time limit exceeded (${limitMs / 1000}s)`;
}

export type JobOutcome<R> =
  | { status: 'done'; result: R }
  | { status: 'timeout'; limitMs: number; partialTrace?: ExecutionTrace }
  | { status: 'failed'; error: string };

export type RuntimeStatus = 'idle' | 'loading' | 'ready' | 'error';
export type RuntimeStatusMap = Record<RuntimeName, RuntimeStatus>;

/** 真实 Worker 上我们用到的那部分；测试里换成假的 */
export interface WorkerLike {
  postMessage(message: WorkerRequest): void;
  terminate(): void;
  onmessage: ((event: { data: WorkerMessage }) => void) | null;
  onerror: ((event: { message?: string; preventDefault?: () => void }) => void) | null;
}

export interface ProblemRunnerOptions {
  /** 返回 null 表示这个环境没有 Worker，之后一律走 runInline */
  createWorker: () => WorkerLike | null;
  runInline: (job: ProblemJob, emit: EmitJobEvent) => Promise<JobResult>;
  runTimeoutMs?: number;
  traceTimeoutMs?: number;
  loadTimeoutMs?: number;
}

export interface ProblemRunner {
  run<J extends ProblemJob>(job: J): Promise<JobOutcome<JobResultFor<J>>>;
  runtimeStatus(): RuntimeStatusMap;
  subscribe(listener: (status: RuntimeStatusMap) => void): () => void;
  dispose(): void;
}

interface ActiveJob {
  id: number;
  job: ProblemJob;
  timer: ReturnType<typeof setTimeout> | null;
  partialTrace?: ExecutionTrace;
  resolve: (outcome: JobOutcome<JobResult>) => void;
}

export function createProblemRunner(options: ProblemRunnerOptions): ProblemRunner {
  const runLimit = options.runTimeoutMs ?? RUN_TIMEOUT_MS;
  const traceLimit = options.traceTimeoutMs ?? TRACE_TIMEOUT_MS;
  const loadLimit = options.loadTimeoutMs ?? LOAD_TIMEOUT_MS;

  let worker: WorkerLike | null = null;
  let workerReady = false;
  let workerUnavailable = false;
  let active: ActiveJob | null = null;
  let nextId = 0;
  let queue: Promise<unknown> = Promise.resolve();

  let status: RuntimeStatusMap = { typescript: 'idle', python: 'idle' };
  const listeners = new Set<(status: RuntimeStatusMap) => void>();

  function setStatus(patch: Partial<RuntimeStatusMap>): void {
    const next = { ...status, ...patch };
    if (next.typescript === status.typescript && next.python === status.python) return;
    status = next;
    listeners.forEach((listener) => listener(status));
  }

  function trackRuntime(event: JobEvent): void {
    if (event.type === 'loading') setStatus({ [event.runtime]: 'loading' });
    if (event.type === 'loaded') setStatus({ [event.runtime]: event.error ? 'error' : 'ready' });
  }

  function killWorker(): void {
    worker?.terminate();
    worker = null;
    workerReady = false;
    // 运行时跟着 Worker 一起没了，下一次要重新加载
    const reset: Partial<RuntimeStatusMap> = {};
    for (const runtime of Object.keys(status) as RuntimeName[]) {
      if (status[runtime] === 'ready' || status[runtime] === 'loading') reset[runtime] = 'idle';
    }
    setStatus(reset);
  }

  function finish(job: ActiveJob, outcome: JobOutcome<JobResult>): void {
    if (job.timer) clearTimeout(job.timer);
    job.timer = null;
    if (active === job) active = null;
    job.resolve(outcome);
  }

  function arm(job: ActiveJob, ms: number, onExpire: () => void): void {
    if (job.timer) clearTimeout(job.timer);
    job.timer = setTimeout(onExpire, ms);
  }

  function armLoad(job: ActiveJob): void {
    arm(job, loadLimit, () => {
      killWorker();
      finish(job, { status: 'failed', error: `The runtime did not load within ${loadLimit / 1000}s` });
    });
  }

  function armRun(job: ActiveJob): void {
    const limitMs = job.job.kind === 'trace' ? traceLimit : runLimit;
    arm(job, limitMs, () => {
      // 超时几乎都是死循环：Worker 卡在用户代码里，只能整个掐掉
      killWorker();
      finish(job, { status: 'timeout', limitMs, partialTrace: job.partialTrace });
    });
  }

  async function runInline(job: ProblemJob): Promise<JobOutcome<JobResult>> {
    try {
      return { status: 'done', result: await options.runInline(job, trackRuntime) };
    } catch (error) {
      return { status: 'failed', error: (error as Error)?.message || String(error) };
    }
  }

  function onMessage(source: WorkerLike, message: WorkerMessage): void {
    if (source !== worker) return;
    if (message.type === 'ready') {
      workerReady = true;
      return;
    }
    const job = active;
    // 被超时掐掉的旧 job 晚到的消息
    if (!job || message.id !== job.id) return;

    switch (message.type) {
      case 'loading':
      case 'loaded':
        trackRuntime(message);
        armLoad(job);
        return;
      case 'running':
        armRun(job);
        return;
      case 'partial':
        job.partialTrace = message.trace;
        return;
      case 'done':
        finish(job, { status: 'done', result: message.result });
        return;
      case 'failed':
        finish(job, { status: 'failed', error: message.error });
    }
  }

  function onError(source: WorkerLike, event: { message?: string; preventDefault?: () => void }): void {
    if (source !== worker) return;
    if (workerReady) {
      // 用户代码里没人接的异步异常（比如 setTimeout 里 throw），和 Worker 本身无关
      event.preventDefault?.();
      return;
    }
    // 脚本都没跑起来（chunk 加载失败之类）：之后一律在主线程跑
    console.warn('Problem runner worker failed to start, falling back to the main thread', event.message);
    workerUnavailable = true;
    killWorker();
    const job = active;
    if (job) {
      if (job.timer) clearTimeout(job.timer);
      active = null;
      void runInline(job.job).then(job.resolve);
    }
  }

  function ensureWorker(): WorkerLike | null {
    if (workerUnavailable) return null;
    if (worker) return worker;
    const created = options.createWorker();
    if (!created) {
      workerUnavailable = true;
      return null;
    }
    created.onmessage = (event) => onMessage(created, event.data);
    created.onerror = (event) => onError(created, event);
    worker = created;
    workerReady = false;
    return created;
  }

  function execute(job: ProblemJob): Promise<JobOutcome<JobResult>> {
    const target = ensureWorker();
    if (!target) return runInline(job);
    return new Promise((resolve) => {
      const entry: ActiveJob = { id: ++nextId, job, timer: null, resolve };
      active = entry;
      // 新 Worker 要先加载脚本，所以 running 之前一律按加载时限算
      armLoad(entry);
      target.postMessage({ id: entry.id, job });
    });
  }

  return {
    run<J extends ProblemJob>(job: J) {
      const outcome = queue.then(() => execute(job));
      queue = outcome.catch(() => undefined);
      return outcome as Promise<JobOutcome<JobResultFor<J>>>;
    },
    runtimeStatus: () => status,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      const job = active;
      killWorker();
      if (job) finish(job, { status: 'failed', error: 'The runner was disposed' });
    },
  };
}

function createBrowserWorker(): WorkerLike | null {
  if (typeof window === 'undefined' || typeof Worker === 'undefined') return null;
  try {
    return new Worker(new URL('../../workers/problemRunner.worker.ts', import.meta.url)) as unknown as WorkerLike;
  } catch (error) {
    console.warn('Web Worker unavailable, falling back to main-thread execution', error);
    return null;
  }
}

let shared: ProblemRunner | null = null;

/** 整个页面共用一个 Worker：Pyodide 只加载一次 */
export function getProblemRunner(): ProblemRunner {
  if (!shared) {
    shared = createProblemRunner({
      createWorker: createBrowserWorker,
      runInline: (job, emit) => runProblemJob(job, mainThreadLoaders, emit),
    });
  }
  return shared;
}

/** 浏览器里的参考解法：和用户代码一样进 Worker，病态输入卡住了也只是这一条超时 */
export const runReferenceInWorker: ReferenceExecutor = async (source, input, { strict, isLinkedList }) => {
  const outcome = await getProblemRunner().run({
    kind: 'run',
    language: 'javascript',
    code: source,
    input,
    strictInput: strict,
    isLinkedList,
    functionName: 'solution',
  });
  if (outcome.status === 'done') return { result: outcome.result.result, error: outcome.result.error };
  if (outcome.status === 'timeout') return { result: null, error: timeLimitMessage(outcome.limitMs) };
  return { result: null, error: outcome.error };
};
