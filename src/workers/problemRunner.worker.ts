/**
 * 算法题执行 Worker
 *
 * 用户代码里一个 `while (true)` 就能把主线程冻住。放到这里跑，
 * 主线程的看门狗随时可以 terminate，最差情况只是这一条用例超时。
 * 一次只处理一个 job（主线程负责排队）。
 */
import { PYODIDE_INDEX_PATH, TYPESCRIPT_COMPILER_PATH } from '../lib/execution/assets';
import {
  createCachedLoader,
  runProblemJob,
  toCloneable,
  type RuntimeLoaders,
  type WorkerMessage,
  type WorkerRequest,
} from '../lib/execution/jobs';

declare function importScripts(...urls: string[]): void;

const context = self as unknown as Worker;
const origin = self.location.origin;

const loaders: RuntimeLoaders = {
  // 编译器九 MB，不静态打进 worker：只跑 JS 的人每次建 worker 都要白白解析一遍
  typescript: createCachedLoader(async () => {
    importScripts(`${origin}${TYPESCRIPT_COMPILER_PATH}`);
    const ts = (self as any).ts;
    if (!ts?.transpileModule) throw new Error('Failed to load TypeScript');
    return ts;
  }),
  python: createCachedLoader(async () => {
    const indexURL = `${origin}${PYODIDE_INDEX_PATH}`;
    /*
     * 新版 Pyodide 拒绝 classic worker（webpack 打出来的 worker 就是 classic 的），
     * 它的判断办法是试调一次 importScripts。加载期间让 importScripts 抛错，
     * 它就按 module worker 走 import() 加载 pyodide.asm.mjs，而 classic worker 里 import() 一样能用。
     */
    const scope = self as unknown as { importScripts: (...urls: string[]) => void };
    const importScriptsBackup = scope.importScripts;
    scope.importScripts = () => {
      throw new TypeError('importScripts is disabled while Pyodide loads');
    };
    try {
      const { loadPyodide } = await import(/* webpackIgnore: true */ `${indexURL}pyodide.mjs`);
      return await loadPyodide({ indexURL, packages: [] });
    } finally {
      scope.importScripts = importScriptsBackup;
    }
  }),
};

function post(message: WorkerMessage): void {
  try {
    context.postMessage(message);
    return;
  } catch (error) {
    if (!('result' in message)) throw error;
  }
  // 用户返回了函数、Symbol 之类过不了边界的值：改写后再发一次
  try {
    context.postMessage({ ...message, result: toCloneable(message.result) });
  } catch (error) {
    context.postMessage({ id: message.id, type: 'failed', error: (error as Error)?.message || String(error) });
  }
}

context.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const { id, job } = event.data;
  try {
    const result = await runProblemJob(job, loaders, (jobEvent) => post({ id, ...jobEvent }));
    post({ id, type: 'done', result });
  } catch (error) {
    post({ id, type: 'failed', error: (error as Error)?.message || String(error) });
  }
};

post({ type: 'ready' });

export {};
