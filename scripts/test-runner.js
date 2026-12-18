#!/usr/bin/env node
/**
 * npm test / npm run test:full 的入口。
 *
 *   node scripts/test-runner.js [--full] [jest 参数...]
 *
 * 一次 jest 进程。默认只选 fast 这个 project；--full 三个都跑；
 * 给了路径过滤时也三个都跑，由路径决定文件在哪个 project（project 的定义见 jest.config.js）。
 * 其余参数原样交给 jest：路径、-t、--coverage、--watch 都行。
 * 过滤一个文件都没匹配上时 jest 自己会以失败退出，不加 --passWithNoTests。
 */
const { spawnSync } = require('child_process');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const JEST = require.resolve('jest/bin/jest');

const args = process.argv.slice(2);
const full = args.includes('--full');
const jestArgs = args.filter((arg) => arg !== '--full');

// 实验台的 wasm 与 Pyodide 不进仓库，dev/build 前才拷进 public/，测试同样要读它们
if (run([path.join(__dirname, 'copy-lab-assets.js')]) !== 0) process.exit(1);

const selectFast = !full && !choosesFiles(jestArgs) ? ['--selectProjects', 'fast'] : [];
// --selectProjects 收数组，放在最后，免得把后面的路径吞成 project 名
const status = run([JEST, '--forceExit', ...jestArgs, ...selectFast], {
  NODE_OPTIONS: [
    process.env.NODE_OPTIONS,
    '--max-old-space-size=8192',
    // Pyodide 用 import() 加载 pyodide.asm.mjs，jest 里要靠这个开关
    '--experimental-vm-modules',
    '--disable-warning=ExperimentalWarning',
  ].filter(Boolean).join(' '),
});
process.exit(status);

/** 参数里有没有路径过滤或显式的 project 选择：有就不替调用方默认 fast */
function choosesFiles(argv) {
  const { yargsOptions } = require('jest-cli');
  const yargs = require(require.resolve('yargs', { paths: [require.resolve('jest-cli')] }));
  const parsed = yargs(argv).options(yargsOptions).help(false).version(false).parse();
  return parsed._.length > 0
    || Boolean(parsed.testPathPatterns && parsed.testPathPatterns.length)
    || Boolean(parsed.selectProjects)
    || Boolean(parsed.findRelatedTests);
}

function run(argv, env = {}) {
  const result = spawnSync(process.execPath, argv, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ...env } });
  if (result.error) throw result.error;
  return result.status ?? 1;
}
