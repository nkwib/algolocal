#!/usr/bin/env node
/**
 * npm test / npm run test:full 的入口。
 *
 *   node scripts/test-runner.js [--full] [jest 参数...]
 *
 * 默认只跑 fast 档：一次 jest，多 worker 并行。--full 跑全部，分三次 jest：
 * fast + slow 一起，再单独跑 pyodide 档（要 --experimental-vm-modules），
 * 最后 serial 档独占机器。档位的定义见 jest.config.js。
 * 其余参数原样交给 jest：路径过滤、-t、--coverage 都行。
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

const runs = full
  ? [{ tier: 'fast,slow' }, { tier: 'pyodide', vmModules: true }, { tier: 'serial' }]
  : [{ tier: 'fast' }];

let exitCode = 0;
for (const { tier, vmModules } of runs) {
  if (full) console.log(`\nTEST_TIER=${tier}`);
  // 带了路径过滤时，总有几次一个文件都匹配不上，那不算失败
  const extra = full && jestArgs.length > 0 ? ['--passWithNoTests'] : [];
  const status = run([JEST, '--forceExit', ...extra, ...jestArgs], {
    TEST_TIER: tier,
    NODE_OPTIONS: [process.env.NODE_OPTIONS, '--max-old-space-size=8192', vmModules && '--experimental-vm-modules']
      .filter(Boolean)
      .join(' '),
  });
  if (status !== 0 && exitCode === 0) exitCode = status;
}
process.exit(exitCode);

function run(argv, env = {}) {
  const result = spawnSync(process.execPath, argv, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ...env } });
  if (result.error) throw result.error;
  return result.status ?? 1;
}
