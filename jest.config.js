const nextJest = require('next/jest')

const createJestConfig = nextJest({
  // Provide the path to your Next.js app to load next.config.js and .env files
  dir: './',
})

/**
 * 测试按文件名后缀分档：
 *   fast     没有档位后缀的文件，npm test 只跑这一档，几秒钟
 *   slow     *.slow.test.ts，一个文件就要十几秒的：关卡反向验证、打真 kubectl 的集成测试
 *   pyodide  *.pyodide.test.ts，要在 jest 里起 Pyodide
 *   serial   *.serial.test.ts，拿墙钟量吞吐的，要独占机器，一次只跑一个文件
 * TEST_TIER 用逗号列出要跑的档，默认 fast。pyodide 和 serial 只能单独跑，原因见 MUST_RUN_ALONE。
 * 几次运行由 scripts/test-runner.js --full 串起来。
 */
const TIERS = (process.env.TEST_TIER || 'fast').split(',')
const TIER_SUFFIX = {
  slow: '\\.slow\\.test\\.',
  pyodide: '\\.pyodide\\.test\\.',
  serial: '\\.serial\\.test\\.',
}
const MUST_RUN_ALONE = {
  pyodide: 'it needs --experimental-vm-modules, which breaks cel-js in the opslab tests',
  serial: 'its tests measure wall-clock time and need the machine to themselves',
}
for (const tier of TIERS) {
  if (tier !== 'fast' && !TIER_SUFFIX[tier]) {
    throw new Error(`Unknown TEST_TIER "${tier}", expected a comma list of fast, ${Object.keys(TIER_SUFFIX).join(', ')}`)
  }
  if (MUST_RUN_ALONE[tier] && TIERS.length > 1) {
    throw new Error(`TEST_TIER=${tier} must run alone: ${MUST_RUN_ALONE[tier]}`)
  }
}

// Add any custom config to be passed to Jest
const customJestConfig = {
  setupFilesAfterEnv: ['<rootDir>/tests/harness/virtualTime.js', '<rootDir>/jest.setup.js'],
  // 定时器一律是假的，时间怎么走见 tests/harness/virtualTime.js。
  // 微任务和 setImmediate 不是定时器，留给 Node 自己（流、Worker 消息都靠它们）
  fakeTimers: {
    enableGlobally: true,
    doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'clearImmediate'],
  },
  testEnvironment: 'node',
  testMatch: TIERS.includes('fast')
    ? ['<rootDir>/tests/**/*.test.js', '<rootDir>/tests/**/*.test.ts']
    : TIERS.map((tier) => `<rootDir>/tests/**/*.${tier}.test.ts`),
  testPathIgnorePatterns: Object.keys(TIER_SUFFIX)
    .filter((tier) => !TIERS.includes(tier))
    .map((tier) => TIER_SUFFIX[tier]),
  collectCoverageFrom: [
    'pages/api/**/*.{js,ts}',
    'src/**/*.{js,ts,tsx}',
    '!**/*.d.ts',
    '!**/node_modules/**',
  ],
  coverageReporters: ['text', 'lcov', 'html'],
  testTimeout: 30000, // 30 seconds timeout for API tests
  maxWorkers: TIERS.includes('serial') ? 1 : '50%',
}

/**
 * createJestConfig 返回的是一个异步函数（next/jest 要先读 next.config.js）。
 * 这里再包一层是为了改 transformIgnorePatterns —— next/jest 默认整个
 * node_modules 都不转译，而 @marcbachmann/cel-js 是纯 ESM 包，
 * 不转译的话 require 它会直接报「Cannot use import statement outside a module」。
 */
module.exports = async () => {
  const config = await createJestConfig(customJestConfig)()

  // next/jest 默认整个 node_modules 都不转译，而 @marcbachmann/cel-js 是纯 ESM 包，
  // 不转译的话 jest 30 会直接抛「Must use import to load ES Module」。
  // next 16 的默认 pattern 是带零宽断言的 pnpm 变体（"(?!(geist|...)/"），
  // 把 @marcbachmann 塞进它的例外列表；没有例外列表的旧格式则保持老写法。
  config.transformIgnorePatterns = (config.transformIgnorePatterns || []).map((pattern) =>
    typeof pattern === 'string' && pattern.includes('(?!(geist|')
      ? pattern.replace('(?!(geist|', '(?!(geist|@marcbachmann|')
      : pattern === '/node_modules/'
        ? '/node_modules/(?!@marcbachmann/)'
        : pattern
  )
  /*
   * Pyodide 的运行时资产被 copy-lab-assets.js 拷进了 public/，也就是**项目内**，
   * 于是 jest 默认会去 transform 它们 —— 而 `pyodide.asm.mjs` 是一个正经的 ESM，
   * 被 babel 转成 CJS 之后当场 `ReferenceError: exports is not defined`。
   *
   * 它们是别人编好的产物，不该被我们的 transform 碰。
   */
  config.transformIgnorePatterns.push('<rootDir>/public/llmlab/pyodide/')
  return config
}