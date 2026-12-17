/**
 * 服务端跑参考解法：放进 worker_threads，并且每次运行都有超时。
 *
 * 加入正式用例的接口要在服务端算期望值。参考解法本身可信，但输入是用户给的：
 * 一个病态输入（很大的 n、让解法不收敛的值）在进程内跑会卡死 Next 服务端，
 * 在桌面版里就是卡死 Electron 主进程。线程可以 terminate，进程内的死循环不行。
 */
import { Worker } from 'worker_threads';
import { buildJavaScriptProgram, parseTestInput, parseTestInputStrict } from '../execution/core';
import type { ReferenceExecutor } from '../customTests/reference';

export const REFERENCE_TIMEOUT_MS = 3000;

/*
 * 线程里只做一件事：执行主线程拼好的程序（buildJavaScriptProgram 的产物）。
 * 用 eval 字符串而不是单独的文件：API 路由被 webpack 打包后没有一个稳定的 .js 路径可指。
 */
const THREAD_SOURCE = `
const { parentPort } = require('worker_threads');
const silent = new Proxy({}, { get: () => () => undefined });
const noTrace = { at() {}, enter() { return 0; }, exit() {}, step() {} };
parentPort.on('message', async ({ id, program }) => {
  let reply;
  try {
    let result = new Function('console', '__trace', program)(silent, noTrace);
    if (result && typeof result.then === 'function') result = await result;
    reply = { id, result, error: null };
  } catch (error) {
    reply = { id, result: null, error: (error && error.message) || String(error) };
  }
  try {
    parentPort.postMessage(reply);
  } catch (error) {
    parentPort.postMessage({ id, result: null, error: 'The reference returned a value that cannot be serialized' });
  }
});
`;

export interface ReferenceSandbox {
  execute: ReferenceExecutor;
  /** 请求结束时调用，线程不留到下一个请求 */
  dispose(): void;
}

export function createReferenceSandbox(timeoutMs: number = REFERENCE_TIMEOUT_MS): ReferenceSandbox {
  let thread: Worker | null = null;
  let nextId = 0;

  const kill = () => {
    void thread?.terminate();
    thread = null;
  };

  const ensureThread = (): Worker => {
    if (!thread) {
      thread = new Worker(THREAD_SOURCE, { eval: true });
      // 线程不该拖住进程退出（jest、Electron 关窗口）
      thread.unref();
    }
    return thread;
  };

  const execute: ReferenceExecutor = async (source, input, { strict, isLinkedList }) => {
    let args: any[];
    try {
      args = strict ? parseTestInputStrict(input) : parseTestInput(input);
    } catch (error: any) {
      return { result: null, error: `Invalid input: ${error?.message || String(error)}` };
    }

    const program = buildJavaScriptProgram(source, args, isLinkedList);
    const target = ensureThread();
    const id = ++nextId;

    return new Promise((resolve) => {
      const cleanup = () => {
        clearTimeout(timer);
        target.off('message', onMessage);
        target.off('error', onError);
      };
      const onMessage = (message: { id: number; result: unknown; error: string | null }) => {
        if (message.id !== id) return;
        cleanup();
        resolve({ result: message.result, error: message.error });
      };
      const onError = (error: Error) => {
        cleanup();
        kill();
        resolve({ result: null, error: error.message || String(error) });
      };
      const timer = setTimeout(() => {
        cleanup();
        kill();
        resolve({ result: null, error: `The reference solution timed out after ${timeoutMs / 1000}s` });
      }, timeoutMs);

      target.on('message', onMessage);
      target.on('error', onError);
      target.postMessage({ id, program });
    });
  };

  return { execute, dispose: kill };
}
