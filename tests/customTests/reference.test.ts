import fs from 'fs';
import path from 'path';
import type { CustomCaseRun } from '../../src/hooks/useWasmExecutor';
import { computeCaseResults, expectedFor, referenceStatus } from '../../src/lib/customTests/reference';

type Problem = {
  id: string;
  tags?: string[];
  solution?: { js?: string };
  tests: Array<{ input: string; output: string }>;
};

const problems: Problem[] = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), 'public', 'problems.json'), 'utf8')
);
const byId = (id: string) => problems.find((problem) => problem.id === id)!;

const run = (overrides: Partial<CustomCaseRun>): CustomCaseRun => ({
  id: 'c1',
  input: '[2,7,11,15],9',
  actual: null,
  error: null,
  logs: [],
  executionTime: 0,
  ...overrides,
});

describe('referenceStatus', () => {
  it('trusts two-sum, whose reference passes all of its tests', async () => {
    expect(await referenceStatus(byId('two-sum'))).toBe('trusted');
  });

  it('distrusts maximum-subarray-sum-with-constraint, whose reference disagrees with its tests', async () => {
    expect(await referenceStatus(byId('maximum-subarray-sum-with-constraint'))).toBe('untrusted');
  });

  it('reports binary-search-implementation as missing a reference', async () => {
    expect(byId('binary-search-implementation').solution?.js?.trim() || '').toBe('');
    expect(await referenceStatus(byId('binary-search-implementation'))).toBe('missing');
  });

  it('distrusts exactly the problems the solution suite lists as known broken', async () => {
    const untrusted: string[] = [];
    for (const problem of problems) {
      if ((await referenceStatus(problem)) === 'untrusted') untrusted.push(problem.id);
    }
    expect(untrusted.sort()).toEqual(['maximum-subarray-sum-with-constraint', 'minimum-critical-path-cost']);
  });

  it('distrusts a reference with no tests to prove it', async () => {
    const problem = { id: 'no-tests', solution: { js: 'module.exports = () => 1;' }, tests: [] };
    expect(await referenceStatus(problem)).toBe('untrusted');
  });

  it('recomputes when the reference changes under the same id', async () => {
    const tests = [{ input: '1', output: '2' }];
    const good = { id: 'memo', solution: { js: 'module.exports = (n) => n + 1;' }, tests };
    const bad = { id: 'memo', solution: { js: 'module.exports = (n) => n;' }, tests };

    expect(await referenceStatus(good)).toBe('trusted');
    expect(await referenceStatus(bad)).toBe('untrusted');
    expect(await referenceStatus({ ...bad, tests: [{ input: '1', output: '1' }] })).toBe('trusted');
  });
});

describe('expectedFor', () => {
  it('computes the value with the reference on a new input', async () => {
    expect(await expectedFor(byId('two-sum'), '[1,5,3], 8')).toEqual({ kind: 'value', value: [1, 2] });
  });

  it('converts linked lists in and out on a linked-list problem', async () => {
    const problem = byId('merge-sorted-lists');
    expect(problem.tags).toContain('linked-list');

    expect(await expectedFor(problem, '[1,5,9],[2,3]')).toEqual({ kind: 'value', value: [1, 2, 3, 5, 9] });
  });

  it('is unavailable without a trusted reference', async () => {
    expect(await expectedFor(byId('binary-search-implementation'), '[1,2,3], 2')).toEqual({
      kind: 'unavailable',
      reason: 'no-reference',
    });
    expect(await expectedFor(byId('maximum-subarray-sum-with-constraint'), '[1,2,3], 2')).toEqual({
      kind: 'unavailable',
      reason: 'reference-untrusted',
    });
  });

  it('is a reference error when the reference throws', async () => {
    const problem = {
      id: 'throws-on-negative',
      solution: { js: 'module.exports = (n) => { if (n < 0) throw new Error("neg"); return n; };' },
      tests: [{ input: '1', output: '1' }],
    };
    expect(await expectedFor(problem, '-1')).toEqual({ kind: 'unavailable', reason: 'reference-error' });
  });

  it('stores the value the way an official test output would be read back', async () => {
    const problem = {
      id: 'infinity',
      solution: { js: 'module.exports = (n) => (n === 0 ? Infinity : n);' },
      tests: [{ input: '1', output: '1' }],
    };
    expect(await expectedFor(problem, '0')).toEqual({ kind: 'value', value: null });
  });
});

describe('computeCaseResults', () => {
  it('marks a matching run passed and a different one failed', async () => {
    const results = await computeCaseResults(byId('two-sum'), [
      run({ id: 'ok', actual: [0, 1] }),
      run({ id: 'wrong', actual: [1, 0] }),
    ]);

    expect(results.map((result) => [result.id, result.passed])).toEqual([
      ['ok', true],
      ['wrong', false],
    ]);
    expect(results[0].expected).toEqual({ kind: 'value', value: [0, 1] });
  });

  it('fails an errored run when the expected value is known', async () => {
    const [result] = await computeCaseResults(byId('two-sum'), [run({ error: 'boom' })]);

    expect(result).toMatchObject({ passed: false, error: 'boom', expected: { kind: 'value' } });
  });

  it('leaves passed null when the expected value is unavailable', async () => {
    const [missing] = await computeCaseResults(byId('binary-search-implementation'), [
      run({ input: '[1,2,3], 2', actual: 1 }),
    ]);
    const [errored] = await computeCaseResults(byId('binary-search-implementation'), [
      run({ input: '[1,2,3], 2', error: 'boom' }),
    ]);

    expect(missing).toMatchObject({ passed: null, actual: 1, expected: { kind: 'unavailable', reason: 'no-reference' } });
    expect(errored.passed).toBeNull();
  });

  it('carries the run fields through', async () => {
    const logs = [{ level: 'log' as const, text: 'hi', source: 'user' as const }];
    const [result] = await computeCaseResults(byId('two-sum'), [
      run({ id: 'x', actual: [0, 1], logs, executionTime: 1.25 }),
    ]);

    expect(result).toEqual({
      id: 'x',
      input: '[2,7,11,15],9',
      actual: [0, 1],
      error: null,
      expected: { kind: 'value', value: [0, 1] },
      passed: true,
      logs,
      executionTime: 1.25,
    });
  });
});
