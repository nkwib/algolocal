/**
 * 主线程上的运行时加载：Worker 不可用时的回退路径，以及 drill 的 TypeScript 转译。
 */
import { PYODIDE_INDEX_PATH, TYPESCRIPT_COMPILER_PATH } from './assets';
import { createCachedLoader, type RuntimeLoaders } from './jobs';

const typescript = createCachedLoader<any>(async () => {
  if (typeof window === 'undefined') {
    throw new Error('TypeScript can only be loaded in browser environment');
  }
  if ((window as any).ts?.transpileModule) return (window as any).ts;

  const script = document.createElement('script');
  script.src = TYPESCRIPT_COMPILER_PATH;
  await new Promise<void>((resolve, reject) => {
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Failed to load TypeScript'));
    document.head.appendChild(script);
  });
  return (window as any).ts;
});

const python = createCachedLoader<any>(async () => {
  if (typeof window === 'undefined') {
    throw new Error('Pyodide can only be loaded in browser environment');
  }
  // webpackIgnore：运行时直接取 public/ 下那份 pyodide.mjs，不让打包器把 npm 包卷进来
  const { loadPyodide } = await import(/* webpackIgnore: true */ `${PYODIDE_INDEX_PATH}pyodide.mjs`);
  return loadPyodide({ indexURL: PYODIDE_INDEX_PATH, packages: [] });
});

export const mainThreadLoaders: RuntimeLoaders = { typescript, python };
