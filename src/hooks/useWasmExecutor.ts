/**
 * React Hook for WASM Code Execution
 * 在浏览器端执行算法题代码
 *
 * 执行本身在 src/lib/execution 里：浏览器中交给可被 terminate 的 Worker（死循环不会冻住页面），
 * 没有 Worker 的环境（SSR、jest）在主线程直接跑同一份代码。
 * JavaScript: Function 构造函数；TypeScript: 本地编译器转译后执行；Python: 本地 Pyodide。
 */
import { useState, useCallback, useEffect } from 'react';

import type { ConsoleLogEntry } from '../lib/consoleCapture';
import {
  calculateMedian,
  calculatePerformanceStats,
  DEFAULT_BENCHMARK_CONFIG,
  functionNameFor,
  SUPPORTED_LANGUAGES,
  transpileWith,
} from '../lib/execution/core';
import { runProblemJob, type JobResultFor, type ProblemJob } from '../lib/execution/jobs';
import { mainThreadLoaders } from '../lib/execution/mainThreadRuntimes';
import { getProblemRunner, timeLimitMessage, type JobOutcome, type RuntimeStatusMap } from '../lib/execution/problemRunner';
import { emptyTrace, type Breakpoint, type ExecutionTrace } from '../lib/trace/types';

export {
  deepEqual,
  executeCode,
  executeJavaScript,
  extractFunctionName,
  parseTestInput,
  parseTestInputStrict,
} from '../lib/execution/core';

export type { Breakpoint, ExecutionTrace, TraceStep } from '../lib/trace/types';

export type { ConsoleLogEntry };

export interface WasmExecutionResult {
  output: string;
  error: string;
  executionTime: number;
  success: boolean;
}

export interface TestResult {
  input: string;
  expected: any;
  actual: any;
  passed: boolean;
  executionTime: number;
  error: string | null;
  /** 这条用例执行期间用户代码产生的输出 */
  logs: ConsoleLogEntry[];
  /** 输出条数超过上限被截断 */
  logsTruncated: boolean;
  /** 超时被看门狗掐掉 */
  timedOut?: boolean;
}

export interface PerformanceStats {
  totalExecutionTime: number;
  averageExecutionTime: number;
  medianExecutionTime: number;
  minExecutionTime: number;
  maxExecutionTime: number;
  standardDeviation: number;
  warmupTime: number;
  iterations: number;
  memoryUsage: {
    heapUsed: number;
    heapTotal: number;
    external: number;
    rss: number;
  };
}

export interface RunTestsResult {
  status: 'success' | 'error';
  total: number;
  passed: number;
  results: TestResult[];
  performance: PerformanceStats;
  error?: string;
}

/**
 * 将 TypeScript 代码转译为 JavaScript。
 *
 * 导出给 drill 的确定性 judge 用：judge 的执行边界只接受 JS，
 * TypeScript 学习者先在这里转译，再交给 runBudgetJudge。
 */
export async function transpileTypeScript(code: string): Promise<string> {
  return transpileWith(await mainThreadLoaders.typescript.load(), code);
}

/** 执行一个 job 的方式：浏览器里是 Worker 版的 runner，测试里直接在进程内跑 */
export type JobExecutor = <J extends ProblemJob>(job: J) => Promise<JobOutcome<JobResultFor<J>>>;

const runInProcess: JobExecutor = async (job) => ({
  status: 'done',
  result: await runProblemJob(job, mainThreadLoaders, () => undefined),
});

const runInWorker: JobExecutor = (job) => getProblemRunner().run(job);

export interface CustomCaseInput {
  id: string;
  input: string;
}

export interface CustomCaseRun {
  id: string;
  input: string;
  actual: unknown;
  error: string | null;
  logs: ConsoleLogEntry[];
  executionTime: number;
  /** 超时被看门狗掐掉 */
  timedOut?: boolean;
}

/**
 * 跑用户自己写的输入：每条只跑一次，不做基准测试，也不碰 problem.tests。
 * 默认在进程内跑，React 之外（node 测试）也能直接调用。
 */
export async function runCustomCasesPure(
  problem: any,
  code: string,
  language: string,
  cases: CustomCaseInput[],
  execute: JobExecutor = runInProcess
): Promise<CustomCaseRun[]> {
  const isLinkedList = Boolean(problem.tags?.includes('linked-list'));
  const functionName = functionNameFor(problem, language);
  const runs: CustomCaseRun[] = [];

  for (const testCase of cases) {
    const base = { id: testCase.id, input: testCase.input };
    const outcome = await execute({
      kind: 'run',
      language,
      code,
      input: testCase.input,
      strictInput: true,
      isLinkedList,
      functionName,
    });

    if (outcome.status === 'done') {
      const { result, error, logs, executionTime } = outcome.result;
      runs.push({ ...base, actual: result, error, logs, executionTime });
    } else if (outcome.status === 'timeout') {
      runs.push({
        ...base,
        actual: null,
        error: timeLimitMessage(outcome.limitMs),
        logs: [],
        executionTime: outcome.limitMs,
        timedOut: true,
      });
    } else {
      runs.push({ ...base, actual: null, error: outcome.error, logs: [], executionTime: 0 });
    }
  }

  return runs;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

type HookRuntimeStatus = { javascript: 'ready' } & RuntimeStatusMap;

/**
 * WASM 执行器 Hook
 */
export function useWasmExecutor() {
  const runner = getProblemRunner();
  const [isLoading, setIsLoading] = useState(false);
  // JavaScript 原生支持，无需加载；TypeScript 编译器和 Pyodide 在 Worker 里加载，状态由 runner 推过来
  const [runtimeStatus, setRuntimeStatus] = useState<HookRuntimeStatus>(() => ({
    javascript: 'ready',
    ...runner.runtimeStatus(),
  }));

  useEffect(() => {
    const sync = (status: RuntimeStatusMap) => setRuntimeStatus({ javascript: 'ready', ...status });
    sync(runner.runtimeStatus());
    return runner.subscribe(sync);
  }, [runner]);

  /**
   * 预加载运行时（在 Worker 里），第一次运行就不用等加载
   */
  const preloadRuntime = useCallback(async (language: string) => {
    if (language !== 'typescript' && language !== 'python') return;
    const current = runner.runtimeStatus()[language];
    if (current === 'ready' || current === 'loading') return;
    await runner.run({ kind: 'preload', language });
  }, [runner]);

  /**
   * 运行测试 - 每条用例 1 次预热 + 3 次测量，每次运行各有一个看门狗
   */
  const runTests = useCallback(async (
    problem: any,
    code: string,
    language: string
  ): Promise<RunTestsResult> => {
    setIsLoading(true);
    const totalStartTime = performance.now();
    const initialMemory = (performance as any).memory?.usedJSHeapSize || 0;

    try {
      // 验证语言是否支持
      if (!SUPPORTED_LANGUAGES.includes(language)) {
        throw new Error(`Language "${language}" is not supported. Supported languages: ${SUPPORTED_LANGUAGES.join(', ')}`);
      }

      const tests = problem.tests || [];
      const results: TestResult[] = [];
      let passedCount = 0;
      let totalWarmupTime = 0;
      const allExecutionTimes: number[] = [];

      const isLinkedList = Boolean(problem.tags?.includes('linked-list'));
      const functionName = functionNameFor(problem, language);

      for (const test of tests) {
        const failed = (error: string, expected: unknown, extra: Partial<TestResult> = {}): TestResult => ({
          input: test.input,
          expected,
          actual: null,
          passed: false,
          executionTime: 0,
          error,
          logs: [],
          logsTruncated: false,
          ...extra,
        });

        let expected: unknown;
        try {
          expected = JSON.parse(test.output);
        } catch (error: any) {
          results.push(failed(error?.message || String(error), test.output));
          continue;
        }

        const outcome = await runInWorker({
          kind: 'benchmark',
          language,
          code,
          input: test.input,
          strictInput: false,
          isLinkedList,
          functionName,
          expected,
        });

        if (outcome.status === 'timeout') {
          // 超时之后后面的用例照样跑（runner 会换一个新 Worker）
          results.push(failed(timeLimitMessage(outcome.limitMs), expected, {
            executionTime: outcome.limitMs,
            timedOut: true,
          }));
          continue;
        }
        if (outcome.status === 'failed') {
          results.push(failed(outcome.error, expected));
          continue;
        }

        const run = outcome.result;
        totalWarmupTime += run.warmupTime;
        allExecutionTimes.push(...run.times);
        if (run.passed) passedCount++;

        results.push({
          input: test.input,
          expected,
          actual: run.error ? null : run.result,
          passed: run.passed,
          // 使用中位数作为该测试用例的执行时间（更稳定）
          executionTime: round2(calculateMedian(run.times)),
          error: run.error,
          logs: run.logs,
          logsTruncated: run.logsTruncated,
        });
      }

      const totalExecutionTime = performance.now() - totalStartTime;
      const finalMemory = (performance as any).memory?.usedJSHeapSize || 0;
      const memoryUsed = Math.max(0, finalMemory - initialMemory);

      // 计算完整的性能统计
      const perfStats = calculatePerformanceStats(allExecutionTimes, totalWarmupTime, DEFAULT_BENCHMARK_CONFIG);

      setIsLoading(false);

      return {
        status: 'success',
        total: tests.length,
        passed: passedCount,
        results,
        performance: {
          ...perfStats,
          // 覆盖总时间为实际测量的总时间
          totalExecutionTime: round2(totalExecutionTime),
          memoryUsage: {
            heapUsed: round2(memoryUsed / 1024 / 1024),
            heapTotal: round2(finalMemory / 1024 / 1024),
            external: 0,
            rss: round2(finalMemory / 1024 / 1024)
          }
        }
      };
    } catch (error: any) {
      setIsLoading(false);
      return {
        status: 'error',
        total: 0,
        passed: 0,
        results: [],
        performance: {
          totalExecutionTime: 0,
          averageExecutionTime: 0,
          medianExecutionTime: 0,
          minExecutionTime: 0,
          maxExecutionTime: 0,
          standardDeviation: 0,
          warmupTime: 0,
          iterations: 0,
          memoryUsage: { heapUsed: 0, heapTotal: 0, external: 0, rss: 0 }
        },
        error: error.message || String(error)
      };
    }
  }, []);

  /**
   * 获取支持的语言列表
   */
  const getSupportedLanguages = useCallback((): string[] => {
    return [...SUPPORTED_LANGUAGES];
  }, []);

  const runCustomCases = useCallback(async (
    problem: any,
    code: string,
    language: string,
    cases: CustomCaseInput[]
  ): Promise<CustomCaseRun[]> => {
    setIsLoading(true);
    try {
      return await runCustomCasesPure(problem, code, language, cases, runInWorker);
    } finally {
      setIsLoading(false);
    }
  }, []);

  /**
   * 带轨迹地跑**一条**用例。
   *
   * 只跑一条是刻意的：轨迹是给「这一条为什么错」用的，
   * 把所有用例都录一遍既慢又没人看。也不做基准测试的多次运行 ——
   * 那样会录出四份一模一样的轨迹。
   */
  const traceExecution = useCallback(async (
    problem: any,
    code: string,
    language: string,
    testIndex: number = 0,
    breakpoints: Breakpoint[] = [],
    input?: string
  ): Promise<{ trace: ExecutionTrace; result: any; error: string | null; logs: ConsoleLogEntry[] }> => {
    let source: string;
    let strictInput: boolean;
    if (input !== undefined) {
      // 自定义用例：和 runCustomCases 一样严格解析，写错的输入直接报出来
      source = input;
      strictInput = true;
    } else {
      const test = (problem.tests || [])[testIndex];
      if (!test) {
        return { trace: { ...emptyTrace(), error: 'No such test case' }, result: null, error: 'No such test case', logs: [] };
      }
      source = test.input;
      strictInput = false;
    }

    const outcome = await runInWorker({
      kind: 'trace',
      language,
      code,
      input: source,
      strictInput,
      isLinkedList: Boolean(problem.tags?.includes('linked-list')),
      functionName: functionNameFor(problem, language),
      breakpoints,
    });

    if (outcome.status === 'done') return outcome.result;
    if (outcome.status === 'timeout') {
      // 被掐掉之前录到的步还在，照样能拖着看死循环是怎么转起来的
      const message = timeLimitMessage(outcome.limitMs);
      const trace = outcome.partialTrace
        ? { ...outcome.partialTrace, completed: false, error: message }
        : { ...emptyTrace(), error: message };
      return { trace, result: null, error: message, logs: [] };
    }
    return { trace: { ...emptyTrace(), error: outcome.error }, result: null, error: outcome.error, logs: [] };
  }, []);

  return {
    runTests,
    runCustomCases,
    traceExecution,
    isLoading,
    runtimeStatus,
    preloadRuntime,
    getSupportedLanguages
  };
}

export default useWasmExecutor;
