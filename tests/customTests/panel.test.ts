import {
  activeAfterRemove,
  addCase,
  appendAiCases,
  clampActive,
  clampPanelHeight,
  describeInvalid,
  EDITOR_RESERVED_HEIGHT,
  PANEL_DEFAULT_HEIGHT,
  PANEL_MIN_HEIGHT,
  parsePanelPrefs,
  removeCase,
  updateCaseInput,
} from '../../src/lib/customTests/panel';
import { MAX_CUSTOM_CASES } from '../../src/lib/customTests/store';
import { validateCaseInput } from '../../src/lib/customTests/validate';
import type { CustomCase } from '../../src/lib/customTests/types';

const problem = { tests: [{ input: '[2,7,11,15],9' }] };

function ids() {
  let n = 0;
  return () => `id-${++n}`;
}

function many(count: number): CustomCase[] {
  return Array.from({ length: count }, (_, i) => ({ id: `x${i}`, input: `[${i}],${i}`, source: 'user' as const }));
}

const fakeT = (key: string, params?: Record<string, string | number>) =>
  params ? `${key} ${JSON.stringify(params)}` : key;

describe('addCase', () => {
  it('appends a user case', () => {
    const next = addCase([], '[1],1', ids());
    expect(next).toEqual([{ id: 'id-1', input: '[1],1', source: 'user' }]);
  });

  it('returns the same list at the cap', () => {
    const full = many(MAX_CUSTOM_CASES);
    expect(addCase(full, '', ids())).toBe(full);
  });
});

describe('removeCase and activeAfterRemove', () => {
  const list = many(3);

  it('removes by id', () => {
    expect(removeCase(list, 'x1').map((c) => c.id)).toEqual(['x0', 'x2']);
  });

  it('keeps the selected tab when a later tab is removed', () => {
    expect(activeAfterRemove(0, 2, 2)).toBe(0);
  });

  it('shifts left when a tab before the selection is removed', () => {
    expect(activeAfterRemove(2, 0, 2)).toBe(1);
  });

  it('falls back to the new last tab when the last selected tab is removed', () => {
    expect(activeAfterRemove(2, 2, 2)).toBe(1);
  });

  it('is 0 for an empty list', () => {
    expect(activeAfterRemove(0, 0, 0)).toBe(0);
  });

  it('clampActive bounds the index', () => {
    expect(clampActive(5, 2)).toBe(1);
    expect(clampActive(-1, 2)).toBe(0);
    expect(clampActive(3, 0)).toBe(0);
  });
});

describe('updateCaseInput', () => {
  it('turns an edited AI case into a user case and drops the why', () => {
    const list: CustomCase[] = [{ id: 'a', input: '[1],1', source: 'ai', why: 'tiny' }];
    expect(updateCaseInput(list, 'a', '[1],2')).toEqual([{ id: 'a', input: '[1],2', source: 'user' }]);
  });

  it('leaves the list untouched when the input is the same', () => {
    const list: CustomCase[] = [{ id: 'a', input: '[1],1', source: 'seed' }];
    expect(updateCaseInput(list, 'a', '[1],1')[0]).toBe(list[0]);
  });
});

describe('appendAiCases', () => {
  it('appends with source ai and why, deduping on the normalized input', () => {
    const existing: CustomCase[] = [{ id: 's', input: '[2,7,11,15],9', source: 'seed' }];
    const out = appendAiCases(
      existing,
      [
        { input: '[2, 7, 11, 15], 9', why: 'same as seed' },
        { input: '[], 0', why: 'empty' },
        { input: '[],0', why: 'dup of previous' },
      ],
      ids()
    );
    expect(out.cases).toEqual([existing[0], { id: 'id-1', input: '[], 0', source: 'ai', why: 'empty' }]);
    expect(out.addedIds).toEqual(['id-1']);
    expect(out.duplicates).toBe(2);
    expect(out.overCap).toBe(0);
  });

  it('respects the case cap', () => {
    const out = appendAiCases(many(MAX_CUSTOM_CASES - 1), [{ input: '[9],100' }, { input: '[9],101' }], ids());
    expect(out.cases).toHaveLength(MAX_CUSTOM_CASES);
    expect(out.addedIds).toEqual(['id-1']);
    expect(out.overCap).toBe(1);
    expect(out.cases[out.cases.length - 1]).not.toHaveProperty('why');
  });
});

describe('describeInvalid', () => {
  const say = (input: string) => describeInvalid(problem, input, validateCaseInput(problem, input), fakeT);

  it('is null for a valid input', () => {
    expect(say('[1,2],3')).toBeNull();
  });

  it('names empty, parse and size problems', () => {
    expect(say('  ')).toBe('testcase.invalid.empty');
    expect(say('[1,2')).toBe('testcase.invalid.parse');
    expect(say(`[${'1,'.repeat(3000)}1],1`)).toContain('testcase.invalid.tooLarge');
  });

  it('reports arity with numbers', () => {
    expect(say('[1,2]')).toBe('testcase.invalid.arity {"expected":2,"got":1}');
  });

  it('reports the first mismatched position with translated kinds', () => {
    expect(say('[1,2],"x"')).toBe(
      'testcase.invalid.kind {"position":2,"expected":"testcase.kind.number","actual":"testcase.kind.string"}'
    );
  });
});

describe('panel prefs', () => {
  it('falls back on missing or corrupt data', () => {
    expect(parsePanelPrefs(null)).toEqual({ height: PANEL_DEFAULT_HEIGHT, collapsed: false });
    expect(parsePanelPrefs('{oops')).toEqual({ height: PANEL_DEFAULT_HEIGHT, collapsed: false });
  });

  it('reads stored values and clamps the height', () => {
    expect(parsePanelPrefs('{"height":10,"collapsed":true}')).toEqual({ height: PANEL_MIN_HEIGHT, collapsed: true });
  });

  it('leaves room for the editor', () => {
    expect(clampPanelHeight(900, 600)).toBe(600 - EDITOR_RESERVED_HEIGHT);
    expect(clampPanelHeight(900, 200)).toBe(PANEL_MIN_HEIGHT);
    expect(clampPanelHeight(Number.NaN)).toBe(PANEL_DEFAULT_HEIGHT);
  });
});
