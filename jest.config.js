const nextJest = require('next/jest')

const createJestConfig = nextJest({
  // Provide the path to your Next.js app to load next.config.js and .env files
  dir: './',
})

/**
 * 测试按文件名后缀分成三个 jest project，一次 jest 进程全跑完：
 *   fast     没有后缀的文件。npm test 只跑这一个，几秒钟
 *   slow     *.slow.test.ts，一个文件就要好几秒的：关卡反向验证、打真 kubectl 的集成测试
 *   pyodide  *.pyodide.test.ts，要在 jest 里起 Pyodide
 * 给了路径就按路径挑文件，不管它在哪个 project（npm test -- tests/x.slow.test.ts 能跑）。
 * 入口是 scripts/test-runner.js：它负责 --experimental-vm-modules 和默认只选 fast。
 */
const SUFFIX = {
  slow: '\\.slow\\.test\\.',
  pyodide: '\\.pyodide\\.test\\.',
}

const shared = {
  setupFilesAfterEnv: ['<rootDir>/tests/harness/virtualTime.js', '<rootDir>/jest.setup.js'],
  testEnvironment: 'node',
  // 定时器一律是假的，时间怎么走见 tests/harness/virtualTime.js。
  // 微任务和 setImmediate 不是定时器，留给 Node 自己（流、Worker 消息都靠它们）
  fakeTimers: {
    enableGlobally: true,
    doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'clearImmediate'],
  },
}

module.exports = async () => {
  const base = await createJestConfig(shared)()
  /*
   * Pyodide 的运行时资产被 copy-lab-assets.js 拷进了 public/，也就是**项目内**，
   * 于是 jest 默认会去 transform 它们 —— 而 `pyodide.asm.mjs` 是一个正经的 ESM，
   * 被 babel 转成 CJS 之后当场 `ReferenceError: exports is not defined`。
   *
   * 它们是别人编好的产物，不该被我们的 transform 碰。
   */
  base.transformIgnorePatterns = [...base.transformIgnorePatterns, '<rootDir>/public/llmlab/pyodide/']

  const project = (name) => ({
    ...base,
    displayName: name,
    testMatch: SUFFIX[name]
      ? [`<rootDir>/tests/**/*.${name}.test.ts`]
      : ['<rootDir>/tests/**/*.test.js', '<rootDir>/tests/**/*.test.ts'],
    testPathIgnorePatterns: [
      ...base.testPathIgnorePatterns,
      ...Object.entries(SUFFIX).filter(([other]) => other !== name).map(([, suffix]) => suffix),
    ],
  })

  return {
    projects: ['fast', 'slow', 'pyodide'].map(project),
    collectCoverageFrom: [
      'pages/api/**/*.{js,ts}',
      'src/**/*.{js,ts,tsx}',
      '!**/*.d.ts',
      '!**/node_modules/**',
    ],
    coverageReporters: ['text', 'lcov', 'html'],
    // 12 核（8 性能核 + 4 能效核）上实测 test:full：6 个 worker 81 s，8 个 74 s，10 个 80 s
    // （能效核拖慢了压轴那一关）。67% 在这台机器上就是 8
    maxWorkers: '67%',
    // 冷缓存时也先起最慢的文件（关卡分片按 tests/stageWeights.json 估）
    testSequencer: '<rootDir>/tests/harness/sequencer.js',
    // npm test 里单个 fast 文件超过 3 秒就算失败，见文件头
    reporters: ['default', '<rootDir>/tests/harness/fastBudgetReporter.js'],
  }
}
