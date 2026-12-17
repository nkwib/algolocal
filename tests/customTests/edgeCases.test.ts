import fs from 'fs';
import path from 'path';
import {
  buildEdgeCaseMessages,
  EdgeCaseProblem,
  filterEdgeCases,
  MAX_EDGE_CASES,
  MAX_EDGE_CASE_WHY,
} from '../../src/lib/customTests/edgeCases';
import { MAX_CASE_INPUT_BYTES } from '../../src/lib/customTests/validate';

type FullProblem = EdgeCaseProblem & { solution?: { js?: string }; tests: Array<{ input: string; output: string }> };

const problems: FullProblem[] = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), 'public', 'problems.json'), 'utf8')
);
const byId = (id: string) => problems.find((problem) => problem.id === id)!;

const twoSum = byId('two-sum');
const mergeLists = byId('merge-sorted-lists');

const prompt = (problem: FullProblem, options = {}) =>
  buildEdgeCaseMessages(problem, options)
    .map((message) => message.content)
    .join('\n');

describe('buildEdgeCaseMessages', () => {
  it('includes signature, template, format exemplars and existing inputs', () => {
    const text = prompt(twoSum, { existingInputs: ['[1, 1], 2', '[9,9],18'] });

    expect(text).toContain('Function: twoSum');
    expect(text).toContain('function twoSum(nums, target)');
    for (const test of twoSum.tests.slice(0, 3)) expect(text).toContain(`- ${test.input}`);
    expect(text).toContain('- [1, 1], 2');
    expect(text).toContain('- [9,9],18');
    expect(text).toMatch(/comma-separated/);
    expect(text).toMatch(/Never include expected outputs/);
  });

  it('caps exemplars at five', () => {
    const exemplarLines = buildEdgeCaseMessages(twoSum)[1]
      .content.split('Example inputs')[1]
      .split('\n\n')[0]
      .split('\n')
      .filter((line) => line.startsWith('- '));
    expect(exemplarLines.length).toBeGreaterThanOrEqual(1);
    expect(exemplarLines.length).toBeLessThanOrEqual(5);
  });

  it('never sends the reference solution or test outputs', () => {
    for (const problem of [twoSum, mergeLists]) {
      const text = prompt(problem);
      expect(problem.solution?.js).toBeTruthy();
      expect(text).not.toContain(problem.solution!.js!);
      // 参考解法的函数体（模板里没有的部分）也不能出现
      expect(text).not.toContain('const dummy = new ListNode(0)');
    }
  });

  it('uses the requested locale and the language template, falling back to js', () => {
    const title = twoSum.title as { en: string; zh: string };
    expect(prompt(twoSum, { locale: 'zh' })).toContain(`Problem: ${title.zh}`);
    expect(prompt(twoSum)).toContain(`Problem: ${title.en}`);
    expect(prompt(twoSum, { language: 'python' })).toContain('Function: two_sum');
    expect(prompt(twoSum, { language: 'typescript' })).toContain('Function: twoSum');
    expect(prompt(twoSum, { language: 'java' })).toContain('Function: twoSum');
  });
});

describe('filterEdgeCases', () => {
  it('keeps valid inputs and drops malformed, wrong arity, wrong kind and oversize ones', () => {
    const huge = `[${Array(MAX_CASE_INPUT_BYTES).fill(1).join(',')}],2`;
    const result = filterEdgeCases(
      twoSum,
      {
        cases: [
          { input: '[-3,4,3,90],0', why: 'negatives' },
          { input: '[1,2', why: 'malformed' },
          { input: '[1,2]', why: 'missing target' },
          { input: '"12",3', why: 'string instead of array' },
          { input: huge, why: 'too big' },
          { input: 42, why: 'not a string' },
          null,
          'just a string',
          { why: 'no input' },
        ],
      },
      []
    );

    expect(result.cases).toEqual([{ input: '[-3,4,3,90],0', why: 'negatives' }]);
    expect(result.dropped).toBe(8);
  });

  it('drops duplicates of existing inputs, official tests and earlier items, ignoring formatting', () => {
    const result = filterEdgeCases(
      twoSum,
      {
        cases: [
          { input: '[ 5, 5 ], 10', why: 'dup of existing' },
          { input: `${twoSum.tests[0].input.replace(',', ', ')}`, why: 'dup of official test' },
          { input: '[0,0],0', why: 'zeros' },
          { input: '[0, 0],  0', why: 'dup within reply' },
        ],
      },
      ['[5,5],10']
    );

    expect(result.cases).toEqual([{ input: '[0,0],0', why: 'zeros' }]);
    expect(result.dropped).toBe(3);
  });

  it('ignores model-sent outputs and other fields', () => {
    const result = filterEdgeCases(
      twoSum,
      { cases: [{ input: '[1,1],2', why: 'equal pair', output: '[9,9]', expected: 'x' }] },
      []
    );
    expect(result.cases).toEqual([{ input: '[1,1],2', why: 'equal pair' }]);
    expect(JSON.stringify(result)).not.toContain('[9,9]');
  });

  it('caps at the case limit, counting the rest as dropped', () => {
    const cases = Array.from({ length: MAX_EDGE_CASES + 3 }, (_, i) => ({ input: `[${i},${i + 100}],${2 * i + 100}` }));
    const result = filterEdgeCases(twoSum, { cases }, []);
    expect(result.cases).toHaveLength(MAX_EDGE_CASES);
    expect(result.dropped).toBe(3);
  });

  it('trims why and defaults it to empty', () => {
    const result = filterEdgeCases(
      twoSum,
      { cases: [{ input: '[1,1],2', why: `  ${'x'.repeat(200)}  ` }, { input: '[2,2],4' }] },
      []
    );
    expect(result.cases[0].why).toBe('x'.repeat(MAX_EDGE_CASE_WHY));
    expect(result.cases[1].why).toBe('');
  });

  it('validates linked-list inputs against the problem shape', () => {
    const result = filterEdgeCases(
      mergeLists,
      { cases: [{ input: '[],[-5]', why: 'one empty' }, { input: '[1,1,1],[1]', why: 'all equal' }, { input: '[1],2', why: 'kind' }] },
      []
    );
    expect(result.cases.map((c) => c.input)).toEqual(['[],[-5]', '[1,1,1],[1]']);
    expect(result.dropped).toBe(1);
  });

  it('accepts a bare array and treats junk as an empty reply', () => {
    expect(filterEdgeCases(twoSum, [{ input: '[1,1],2' }], []).cases).toHaveLength(1);
    expect(filterEdgeCases(twoSum, 'nope', [])).toEqual({ cases: [], dropped: 0 });
    expect(filterEdgeCases(twoSum, { cases: 'nope' }, [])).toEqual({ cases: [], dropped: 0 });
  });
});
