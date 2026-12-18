/**
 * Fails an `npm test` run when a fast-project file takes longer than its budget
 * (3 s by default, FAST_TEST_BUDGET_MS to override, 0 to turn it off).
 *
 * npm test stays a few seconds only while every fast file is short: one 8 s file sets the
 * wall time on its own, however many workers there are. A file over budget belongs in the
 * slow project (rename it to *.slow.test.ts) or should be split.
 *
 * Only runs made of fast files alone are checked; in a full run the fast files share the
 * machine with the stage sweeps and their times say nothing.
 */
const DEFAULT_BUDGET_MS = 3000;

class FastBudgetReporter {
  constructor(globalConfig) {
    const raw = process.env.FAST_TEST_BUDGET_MS;
    this.budget = raw === undefined || raw === '' ? DEFAULT_BUDGET_MS : Number(raw);
    this.rootDir = globalConfig.rootDir;
    this.over = [];
  }

  onTestResult(test, result) {
    const ms = result.perfStats.runtime;
    if (this.budget > 0 && ms > this.budget) this.over.push({ path: test.path, ms });
  }

  onRunComplete(contexts) {
    const fastOnly = [...contexts].every((context) => context.config.displayName?.name === 'fast');
    if (!fastOnly) this.over = [];
    if (this.over.length === 0) return;
    const lines = this.over
      .sort((a, b) => b.ms - a.ms)
      .map(({ path, ms }) => `  ${(ms / 1000).toFixed(1)} s  ${path.replace(`${this.rootDir}/`, '')}`);
    process.stderr.write(
      `\nFast test budget is ${this.budget / 1000} s per file; these took longer:\n${lines.join('\n')}\n`
      + 'Split the file, or move the slow part to a *.slow.test.ts file (see tests/README.md).\n'
      + 'FAST_TEST_BUDGET_MS overrides the budget, 0 turns the check off.\n',
    );
  }

  getLastError() {
    if (this.over.length > 0) return new Error(`${this.over.length} fast test file(s) over budget`);
    return undefined;
  }
}

module.exports = FastBudgetReporter;
