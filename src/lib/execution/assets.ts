/**
 * 算法题运行时的本地资产路径。
 *
 * 这个 app 离线优先，编译器和 Pyodide 都从 public/ 下取，不走 CDN。
 * 文件由 scripts/copy-lab-assets.js 从 node_modules 拷过去，
 * 打包白名单在 electron-builder.config.js。
 */
export const TYPESCRIPT_COMPILER_PATH = '/vendor/typescript.js';

/** 和 llmlab 共用同一份 Pyodide */
export const PYODIDE_INDEX_PATH = '/llmlab/pyodide/';
