/**
 * 主线程的 runner：看门狗、换 Worker、加载期的宽限、以及没有 Worker 时的回退。
 * Worker 用假的，消息由测试手动发。
 */
import type { JobEvent, JobResult, ProblemJob, RunJob, WorkerMessage, WorkerRequest } from '../../src/lib/execution/jobs';
import {
  createProblemRunner,
  LOAD_TIMEOUT_MS,
  RUN_TIMEOUT_MS,
  TRACE_TIMEOUT_MS,
  type WorkerLike,
} from '../../src/lib/execution/problemRunner';

class FakeWorker implements WorkerLike {
  posted: WorkerRequest[] = [];
  terminated = false;
  onmessage: WorkerLike['onmessage'] = null;
  onerror: WorkerLike['onerror'] = null;

  postMessage(message: WorkerRequest) {
    this.posted.push(message);
  }

  terminate() {
    this.terminated = true;
  }

  send(message: WorkerMessage) {
    this.onmessage?.({ data: message });
  }

  /** 当前这条 job 的 id */
  get lastId(): number {
    return this.posted[this.posted.length - 1].id;
  }
}

const runJob = (input = '[1,2],3'): RunJob => ({
  kind: 'run',
  language: 'javascript',
  code: 'module.exports = (a, b) => a',
  input,
  strictInput: true,
  isLinkedList: false,
  functionName: 'solution',
});

const doneResult: JobResult = { result: 1, error: null, executionTime: 1, logs: [], logsTruncated: false };

async function flush() {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

function setup() {
  const workers: FakeWorker[] = [];
  const runInline = jest.fn(async (_job: ProblemJob, _emit: (event: JobEvent) => void) => doneResult);
  const runner = createProblemRunner({
    createWorker: () => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    },
    runInline,
  });
  return { runner, workers, runInline };
}

/** 记下 promise 有没有 settle，配合假时钟用 */
function track<T>(promise: Promise<T>) {
  const state: { settled: boolean; value?: T } = { settled: false };
  promise.then((value) => {
    state.settled = true;
    state.value = value;
  });
  return state;
}

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('createProblemRunner', () => {
  it('posts the job to a lazily created worker and resolves with its result', async () => {
    const { runner, workers } = setup();
    expect(workers).toHaveLength(0);

    const outcome = runner.run(runJob());
    await flush();
    expect(workers).toHaveLength(1);
    const [worker] = workers;
    expect(worker.posted[0].job).toEqual(runJob());

    worker.send({ type: 'ready' });
    worker.send({ id: worker.lastId, type: 'running' });
    worker.send({ id: worker.lastId, type: 'done', result: doneResult });

    await expect(outcome).resolves.toEqual({ status: 'done', result: doneResult });
    expect(worker.terminated).toBe(false);
  });

  it('terminates the worker when a run exceeds the limit, and the next job gets a fresh worker', async () => {
    const { runner, workers } = setup();

    const first = track(runner.run(runJob()));
    await flush();
    const [stuck] = workers;
    stuck.send({ type: 'ready' });
    stuck.send({ id: stuck.lastId, type: 'running' });

    jest.advanceTimersByTime(RUN_TIMEOUT_MS - 1);
    await flush();
    expect(first.settled).toBe(false);

    jest.advanceTimersByTime(1);
    await flush();
    expect(first.value).toEqual({ status: 'timeout', limitMs: RUN_TIMEOUT_MS, partialTrace: undefined });
    expect(stuck.terminated).toBe(true);

    const second = runner.run(runJob());
    await flush();
    expect(workers).toHaveLength(2);
    const fresh = workers[1];
    fresh.send({ type: 'ready' });
    fresh.send({ id: fresh.lastId, type: 'running' });
    fresh.send({ id: fresh.lastId, type: 'done', result: doneResult });
    await expect(second).resolves.toEqual({ status: 'done', result: doneResult });
  });

  it('restarts the watchdog on every run, so a benchmark is limited per run', async () => {
    const { runner, workers } = setup();
    const outcome = track(runner.run({ ...runJob(), kind: 'benchmark', strictInput: false, expected: 1 }));
    await flush();
    const [worker] = workers;
    worker.send({ type: 'ready' });

    for (let run = 0; run < 4; run++) {
      worker.send({ id: worker.lastId, type: 'running' });
      jest.advanceTimersByTime(RUN_TIMEOUT_MS - 100);
      await flush();
      expect(outcome.settled).toBe(false);
    }

    jest.advanceTimersByTime(100);
    await flush();
    expect(outcome.value).toMatchObject({ status: 'timeout' });
  });

  it('does not count runtime loading as run time and reports the runtime status', async () => {
    const { runner, workers } = setup();
    const statuses: string[] = [];
    runner.subscribe((status) => statuses.push(status.python));

    const outcome = track(runner.run({ ...runJob(), language: 'python' }));
    await flush();
    const [worker] = workers;

    // 还没收到 running：Worker 脚本加载、Pyodide 加载都按加载时限算
    jest.advanceTimersByTime(RUN_TIMEOUT_MS * 5);
    worker.send({ type: 'ready' });
    worker.send({ id: worker.lastId, type: 'loading', runtime: 'python' });
    expect(runner.runtimeStatus().python).toBe('loading');
    jest.advanceTimersByTime(RUN_TIMEOUT_MS * 10);
    await flush();
    expect(outcome.settled).toBe(false);

    worker.send({ id: worker.lastId, type: 'loaded', runtime: 'python' });
    expect(runner.runtimeStatus().python).toBe('ready');
    worker.send({ id: worker.lastId, type: 'running' });
    jest.advanceTimersByTime(RUN_TIMEOUT_MS);
    await flush();

    expect(outcome.value).toMatchObject({ status: 'timeout' });
    // 运行时跟着被掐掉的 Worker 一起没了
    expect(runner.runtimeStatus().python).toBe('idle');
    expect(statuses).toEqual(['loading', 'ready', 'idle']);
  });

  it('fails a job whose runtime never finishes loading', async () => {
    const { runner, workers } = setup();
    const outcome = track(runner.run(runJob()));
    await flush();
    jest.advanceTimersByTime(LOAD_TIMEOUT_MS);
    await flush();
    expect(outcome.value).toMatchObject({ status: 'failed' });
    expect(workers[0].terminated).toBe(true);
  });

  it('gives trace jobs their own limit and keeps the partial trace', async () => {
    const { runner, workers } = setup();
    const outcome = track(runner.run({ ...runJob(), kind: 'trace', breakpoints: [] }));
    await flush();
    const [worker] = workers;
    worker.send({ type: 'ready' });
    worker.send({ id: worker.lastId, type: 'running' });
    const partial = { steps: [{ line: 1, depth: 0, fn: 'f', vars: [], stack: ['f'] }], droppedSteps: 0, truncated: false, completed: false };
    worker.send({ id: worker.lastId, type: 'partial', trace: partial });

    jest.advanceTimersByTime(RUN_TIMEOUT_MS);
    await flush();
    expect(outcome.settled).toBe(false);

    jest.advanceTimersByTime(TRACE_TIMEOUT_MS - RUN_TIMEOUT_MS);
    await flush();
    expect(outcome.value).toEqual({ status: 'timeout', limitMs: TRACE_TIMEOUT_MS, partialTrace: partial });
  });

  it('runs jobs one at a time', async () => {
    const { runner, workers } = setup();
    const first = runner.run(runJob('[1],1'));
    const second = runner.run(runJob('[2],2'));
    await flush();
    const [worker] = workers;
    expect(worker.posted).toHaveLength(1);

    worker.send({ type: 'ready' });
    worker.send({ id: worker.lastId, type: 'done', result: doneResult });
    await first;
    await flush();
    expect(worker.posted).toHaveLength(2);
    expect((worker.posted[1].job as { input: string }).input).toBe('[2],2');

    worker.send({ id: worker.lastId, type: 'done', result: doneResult });
    await expect(second).resolves.toMatchObject({ status: 'done' });
  });

  it('ignores late messages from a worker that was already terminated', async () => {
    const { runner, workers } = setup();
    const first = runner.run(runJob());
    await flush();
    const [old] = workers;
    old.send({ type: 'ready' });
    old.send({ id: old.lastId, type: 'running' });
    jest.advanceTimersByTime(RUN_TIMEOUT_MS);
    await first;

    const second = track(runner.run(runJob()));
    await flush();
    old.send({ id: workers[1].lastId, type: 'done', result: { ...doneResult, result: 'stale' } });
    await flush();
    expect(second.settled).toBe(false);

    workers[1].send({ type: 'ready' });
    workers[1].send({ id: workers[1].lastId, type: 'done', result: doneResult });
    await flush();
    expect(second.value).toEqual({ status: 'done', result: doneResult });
  });

  it('keeps going after an uncaught async error from user code once the worker is up', async () => {
    const { runner, workers, runInline } = setup();
    const outcome = runner.run(runJob());
    await flush();
    const [worker] = workers;
    worker.send({ type: 'ready' });
    const preventDefault = jest.fn();
    worker.onerror?.({ message: 'boom', preventDefault });
    expect(preventDefault).toHaveBeenCalled();

    worker.send({ id: worker.lastId, type: 'done', result: doneResult });
    await expect(outcome).resolves.toMatchObject({ status: 'done' });
    expect(runInline).not.toHaveBeenCalled();
  });

  it('falls back to the main thread when the worker script fails to start', async () => {
    const { runner, workers, runInline } = setup();
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const outcome = runner.run(runJob());
      await flush();
      workers[0].onerror?.({ message: 'chunk failed' });
      await expect(outcome).resolves.toEqual({ status: 'done', result: doneResult });
      expect(runInline).toHaveBeenCalledTimes(1);

      await runner.run(runJob());
      expect(workers).toHaveLength(1);
      expect(runInline).toHaveBeenCalledTimes(2);
    } finally {
      warn.mockRestore();
    }
  });

  it('runs on the main thread when there is no Worker', async () => {
    const runInline = jest.fn(async (_job: ProblemJob, emit: (event: JobEvent) => void) => {
      emit({ type: 'loading', runtime: 'typescript' });
      emit({ type: 'loaded', runtime: 'typescript' });
      return doneResult;
    });
    const runner = createProblemRunner({ createWorker: () => null, runInline });

    await expect(runner.run(runJob())).resolves.toEqual({ status: 'done', result: doneResult });
    expect(runInline).toHaveBeenCalledWith(runJob(), expect.any(Function));
    expect(runner.runtimeStatus().typescript).toBe('ready');
  });

  it('turns a throwing inline run into a failed outcome', async () => {
    const runner = createProblemRunner({
      createWorker: () => null,
      runInline: async () => {
        throw new Error('nope');
      },
    });
    await expect(runner.run(runJob())).resolves.toEqual({ status: 'failed', error: 'nope' });
  });
});
