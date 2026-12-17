import fs from 'fs';
import path from 'path';
import { parseTestInput, parseTestInputStrict } from '../../src/hooks/useWasmExecutor';
import {
  MAX_CASE_INPUT_BYTES,
  normalizeCaseInput,
  validateCaseInput,
} from '../../src/lib/customTests/validate';

const problems: Array<{ id: string; tests: Array<{ input: string; output: string }> }> = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), 'public', 'problems.json'), 'utf8')
);
const byId = (id: string) => problems.find((problem) => problem.id === id)!;

const twoSum = { tests: [{ input: '[2,7,11,15],9' }] };

describe('parseTestInputStrict', () => {
  it('parses every top-level part as JSON', () => {
    expect(parseTestInputStrict('[1,[2,3]], "a,b", {"k":[1,2]}, null')).toEqual([
      [1, [2, 3]],
      'a,b',
      { k: [1, 2] },
      null,
    ]);
    expect(parseTestInputStrict('42')).toEqual([42]);
  });

  it('throws where the lenient parser falls back to the raw string', () => {
    for (const input of ['[1,2', 'abc', '1,,2', '', '[1],nope']) {
      expect(() => parseTestInputStrict(input)).toThrow();
      expect(parseTestInput(input)).toEqual([input]);
    }
  });

  it('agrees with the lenient parser on every input in the library', () => {
    for (const problem of problems) {
      for (const test of problem.tests) {
        expect(parseTestInputStrict(test.input)).toEqual(parseTestInput(test.input));
      }
    }
  });
});

describe('validateCaseInput', () => {
  it('accepts an input shaped like the first test and returns its args', () => {
    expect(validateCaseInput(twoSum, '[1, 2, 3], 5')).toEqual({ ok: true, args: [[1, 2, 3], 5] });
  });

  it('rejects empty and whitespace-only input', () => {
    expect(validateCaseInput(twoSum, '')).toMatchObject({ ok: false, reason: 'empty' });
    expect(validateCaseInput(twoSum, '  \n ')).toMatchObject({ ok: false, reason: 'empty' });
  });

  it('caps the input size in bytes, not characters', () => {
    const fits = `[${'1,'.repeat((MAX_CASE_INPUT_BYTES - 6) / 2)}1],9`;
    expect(new TextEncoder().encode(fits).length).toBeLessThanOrEqual(MAX_CASE_INPUT_BYTES);
    expect(validateCaseInput(twoSum, fits).ok).toBe(true);

    expect(validateCaseInput(twoSum, `[${'1,'.repeat(MAX_CASE_INPUT_BYTES)}1],9`)).toMatchObject({
      ok: false,
      reason: 'too-large',
    });
    const multibyte = `"${'é'.repeat(MAX_CASE_INPUT_BYTES / 2)}"`;
    expect(multibyte.length).toBeLessThanOrEqual(MAX_CASE_INPUT_BYTES);
    expect(validateCaseInput({}, multibyte)).toMatchObject({ ok: false, reason: 'too-large' });
  });

  it('rejects input that does not parse strictly', () => {
    expect(validateCaseInput(twoSum, '[1,2, 9')).toMatchObject({ ok: false, reason: 'parse' });
    expect(validateCaseInput(twoSum, 'nums=[1], target=2')).toMatchObject({ ok: false, reason: 'parse' });
  });

  it('rejects the wrong number of arguments', () => {
    expect(validateCaseInput(twoSum, '[1,2]')).toMatchObject({ ok: false, reason: 'arity' });
    expect(validateCaseInput(twoSum, '[1,2], 3, 4')).toMatchObject({ ok: false, reason: 'arity' });
  });

  it('rejects a JSON kind that differs from the first test at the same position', () => {
    expect(validateCaseInput(twoSum, '"1,2", 3')).toMatchObject({ ok: false, reason: 'kind' });
    expect(validateCaseInput(twoSum, '[1,2], "3"')).toMatchObject({ ok: false, reason: 'kind' });
    expect(validateCaseInput(twoSum, '[1,2], null')).toMatchObject({ ok: false, reason: 'kind' });
    expect(validateCaseInput(twoSum, '{"a":1}, 3')).toMatchObject({ ok: false, reason: 'kind' });
  });

  it('checks only size and parse when the problem has no tests', () => {
    expect(validateCaseInput({}, '"anything", true, {"a":null}')).toEqual({
      ok: true,
      args: ['anything', true, { a: null }],
    });
    expect(validateCaseInput({ tests: [] }, '[1')).toMatchObject({ ok: false, reason: 'parse' });
  });

  it('follows the wrapped single-array shape of minimum-spanning-tree-with-odd-degree-constraint', () => {
    const problem = byId('minimum-spanning-tree-with-odd-degree-constraint');

    expect(validateCaseInput(problem, '[3, [[0,1,2],[1,2,3]], 1]')).toEqual({
      ok: true,
      args: [[3, [[0, 1, 2], [1, 2, 3]], 1]],
    });
    expect(validateCaseInput(problem, '3, [[0,1,2],[1,2,3]], 1')).toMatchObject({ ok: false, reason: 'arity' });
  });

  it('accepts every existing test of every problem', () => {
    for (const problem of problems) {
      for (const test of problem.tests) {
        expect([problem.id, validateCaseInput(problem, test.input).ok]).toEqual([problem.id, true]);
      }
    }
  });
});

describe('normalizeCaseInput', () => {
  it('ignores whitespace and equivalent number spellings', () => {
    expect(normalizeCaseInput(' [ 1, 2 ,3 ] ,  9 ')).toBe('[1,2,3],9');
    expect(normalizeCaseInput('[1.0, 2e0], 9')).toBe(normalizeCaseInput('[1,2],9'));
    expect(normalizeCaseInput('{"a": [1, 2]}')).toBe('{"a":[1,2]}');
  });

  it('falls back to the trimmed input when it does not parse', () => {
    expect(normalizeCaseInput('  [1, 2  ')).toBe('[1, 2');
  });
});
