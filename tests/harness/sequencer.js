/**
 * Test order for a run: longest first, so no worker is left with a slow file at the end.
 *
 * jest's default sequencer does this only when its cache has a duration for the file;
 * without one (a fresh checkout, CI) it falls back to file size, and the stage part
 * files are three lines long, so the slowest work in the suite would start last.
 * Here a stage part is estimated from tests/stageWeights.json (or its cached time, if
 * larger), and any other file without a cached duration from its project.
 */
const Sequencer = require('@jest/test-sequencer').default;
const { estimatePart } = require('../stageParts');

// 没有缓存也不是分片文件时的估计（秒）：slow / pyodide 的文件动辄几秒，fast 的按定义不到 3 秒
const PROJECT_GUESS = { slow: 5, pyodide: 5, fast: 0 };

class LongestFirstSequencer extends Sequencer {
  sort(tests) {
    const estimates = new Map();
    for (const test of tests) {
      test.duration = this.time(test);
      const project = test.context.config.displayName?.name;
      // 分片文件取缓存与表里较大的那个：上一次产物缺失、整份跳过时缓存里只有零点几秒
      const part = estimatePart(test.path);
      const cached = test.duration != null ? test.duration / 1000 : null;
      estimates.set(test, part != null
        ? Math.max(part, cached ?? 0)
        : cached ?? PROJECT_GUESS[project] ?? 0);
    }
    const size = (test) => test.context.hasteFS.getSize(test.path) ?? 0;
    return tests.sort((a, b) =>
      Number(this.hasFailed(b)) - Number(this.hasFailed(a))
      || estimates.get(b) - estimates.get(a)
      || size(b) - size(a));
  }
}

module.exports = LongestFirstSequencer;
