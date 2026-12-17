/**
 * AI 变体题的验证与落库（PR3）。
 *
 * 三个不变量：
 *   - 期望输出全部由可信 oracle 重算，模型给的数字只用来比对；
 *   - canonical 错误做法（DFS 找第一条路）必须通过所有 reachable、
 *     并至少在一个 shortest 上用例上失败，否则候选没有区分度，拒绝；
 *   - 落库全有或全无：任何验证失败都不写任何一个字节。
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { deepEqual, executeJavaScript, parseTestInput } from '../../src/hooks/useWasmExecutor';
import { CANONICAL_SOLUTION, validateAndSave, validateDrillVariation } from '../../src/lib/drills/oracle';

const VALID_DRAFT = {
  id: 'sp-ai-test',
  title: { en: 'AI variation: two piers', zh: 'AI 变体：两个码头' },
  description: {
    en: 'Find the cheapest route on an undirected weighted graph.',
    zh: '在无向带权图上找到最便宜的路线。',
  },
  examples: [{ input: 'n = 4, edges = [[0,1,5],[1,3,5],[0,2,1],[2,3,1]], start = 0, end = 3', output: '2' }],
  tests: [
    { input: '4, [[0,1,2],[2,3,5]], 0, 3', output: '-1', label: 'reachable' },
    { input: '3, [[0,1,1],[1,2,2]], 0, 2', output: '3', label: 'reachable' },
    // 两条等代价路线各 5：oracle 只认代价，不指定具体路线
    { input: '4, [[0,1,2],[1,3,3],[0,2,2],[2,3,3]], 0, 3', output: '5', label: 'reachable' },
    { input: '4, [[0,1,5],[1,3,5],[0,2,1],[2,3,1]], 0, 3', output: '2', label: 'shortest' },
  ],
};

async function passesAll(problem: { solution: { js: string }; tests: Array<{ input: string; output: string }> }) {
  for (const test of problem.tests) {
    const args = parseTestInput(test.input);
    const outcome = await executeJavaScript(problem.solution.js, args, false);
    if (outcome.error !== null || !deepEqual(outcome.result, JSON.parse(test.output))) return false;
  }
  return true;
}

function makeTempLibrary(): { root: string; snapshot: () => string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'drill-var-'));
  const content = JSON.stringify([{ id: 'existing-problem', stub: true }], null, 2) + '\n';
  fs.mkdirSync(path.join(root, 'public'), { recursive: true });
  fs.mkdirSync(path.join(root, 'problems'), { recursive: true });
  fs.writeFileSync(path.join(root, 'public', 'problems.json'), content);
  fs.writeFileSync(path.join(root, 'problems', 'problems.json'), content);
  const snapshot = () => content;
  return { root, snapshot };
}

describe('the AI variation validator', () => {
  it('accepts a well-formed draft and synthesizes the runner, never taking one from the model', async () => {
    const result = await validateDrillVariation(VALID_DRAFT);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.problem.template.js).toContain('module.exports = shortestDistance');
      expect(result.problem.solution.js).toBe(CANONICAL_SOLUTION);
      expect(await passesAll(result.problem)).toBe(true);
    }
  });

  it('rejects an expected output the oracle disagrees with', async () => {
    const draft = {
      ...VALID_DRAFT,
      tests: VALID_DRAFT.tests.map((t, i) => (i === 3 ? { ...t, output: '3' } : t)),
    };
    const result = await validateDrillVariation(draft);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.includes('oracle'))).toBe(true);
    }
  });

  it('rejects a candidate whose labelled cases the canonical wrong approach would clear', async () => {
    // 每个用例 DFS 第一条路都能过（包括 shortest）：没有区分度
    const draft = {
      ...VALID_DRAFT,
      tests: [
        { input: '4, [[0,1,2],[2,3,5]], 0, 3', output: '-1', label: 'reachable' },
        { input: '3, [[0,1,1],[1,2,2]], 0, 2', output: '3', label: 'reachable' },
        { input: '3, [[0,1,1],[1,2,2]], 0, 2', output: '3', label: 'shortest' },
      ],
    };
    const result = await validateDrillVariation(draft);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.includes('cannot tell the mistake apart'))).toBe(true);
    }
  });

  it('rejects labels other than reachable and shortest', async () => {
    const draft = {
      ...VALID_DRAFT,
      tests: VALID_DRAFT.tests.map((t, i) => (i === 0 ? { ...t, label: '__proto__' } : t)),
    };
    const result = await validateDrillVariation(draft);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.some((e) => e.includes('label must be'))).toBe(true);
  });

  it('rejects a candidate without labels', async () => {
    const draft = { ...VALID_DRAFT, tests: VALID_DRAFT.tests.map((t) => ({ input: t.input, output: t.output })) };
    const result = await validateDrillVariation(draft);
    expect(result.ok).toBe(false);
  });

  it('writes nothing when validation fails, and persists atomically when it passes', async () => {
    const { root, snapshot } = makeTempLibrary();
    const invalid = { ...VALID_DRAFT, tests: VALID_DRAFT.tests.map((t, i) => (i === 3 ? { ...t, output: '3' } : t)) };

    const failed = await validateAndSave(invalid, root);
    expect(failed.ok).toBe(false);
    expect(
      fs.readFileSync(path.join(root, 'public', 'problems.json'), 'utf8')
    ).toBe(snapshot());
    expect(
      fs.readFileSync(path.join(root, 'problems', 'problems.json'), 'utf8')
    ).toBe(snapshot());

    const saved = await validateAndSave(VALID_DRAFT, root);
    expect(saved.ok).toBe(true);
    const pub = JSON.parse(fs.readFileSync(path.join(root, 'public', 'problems.json'), 'utf8'));
    const src = JSON.parse(fs.readFileSync(path.join(root, 'problems', 'problems.json'), 'utf8'));
    expect(pub.map((p: { id: string }) => p.id)).toContain('sp-ai-test');
    expect(JSON.stringify(pub)).toBe(JSON.stringify(src));
    if (saved.ok) {
      expect(await passesAll(saved.problem)).toBe(true);
    }
  });

  it.each([
    ['a fractional node index', '3, [[0.5,1,1]], 0, 2', '-1'],
    ['a fractional start', '3, [[0,1,1],[1,2,1]], 0.5, 2', '2'],
    ['a fractional weight', '3, [[0,1,1.5],[1,2,1]], 0, 2', '2.5'],
    ['a node count above the limit', '2000000, [[0,1,1]], 0, 1999999', '-1'],
    [
      'an edge count above the limit',
      `3, [${Array.from({ length: 5001 }, () => '[0,1,1]').join(',')}], 0, 1`,
      '1',
    ],
  ])('rejects a case with %s without throwing', async (_name, input, output) => {
    const draft = { ...VALID_DRAFT, tests: [...VALID_DRAFT.tests, { input, output }] };
    const result = await validateDrillVariation(draft);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.startsWith(`test ${draft.tests.length}: input must be`))).toBe(true);
    }
  });

  it('derives examples from validated tests and ignores model-written examples', async () => {
    const draft = {
      ...VALID_DRAFT,
      examples: [{ input: 'n = 2, edges = [[0,1,1]], start = 0, end = 1', output: '999' }, { input: 42 }],
    };
    const result = await validateDrillVariation(draft as any);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.problem.examples).toEqual([
        { input: 'n = 4, edges = [[0,1,5],[1,3,5],[0,2,1],[2,3,1]], start = 0, end = 3', output: '2' },
        { input: 'n = 4, edges = [[0,1,2],[2,3,5]], start = 0, end = 3', output: '-1' },
      ]);
    }
  });

  it('dedupes ids instead of colliding', async () => {
    const { root } = makeTempLibrary();
    await validateAndSave(VALID_DRAFT, root);
    const again = await validateAndSave(VALID_DRAFT, root);
    expect(again.ok).toBe(true);
    if (again.ok) {
      expect(again.problem.id).toBe('sp-ai-test-2');
    }
  });
});
