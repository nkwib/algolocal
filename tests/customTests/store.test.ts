import { loadCustomCases, newCaseId, saveCustomCases } from '../../src/lib/customTests/store';
import type { CustomCase } from '../../src/lib/customTests/types';

class MemoryStorage {
  private store = new Map<string, string>();
  get length() {
    return this.store.size;
  }
  getItem(key: string) {
    return this.store.has(key) ? this.store.get(key)! : null;
  }
  setItem(key: string, value: string) {
    this.store.set(key, value);
  }
  removeItem(key: string) {
    this.store.delete(key);
  }
  key(index: number) {
    return Array.from(this.store.keys())[index] ?? null;
  }
  clear() {
    this.store.clear();
  }
}

const problem = {
  id: 'two-sum',
  tests: [
    { input: '[2,7,11,15],9' },
    { input: '[3,2,4],6' },
    { input: '[3,3],6' },
  ],
};

const storage = () => (global as any).window.localStorage as MemoryStorage;

describe('custom test store', () => {
  beforeEach(() => {
    (global as any).window = { localStorage: new MemoryStorage() };
  });

  afterEach(() => {
    delete (global as any).window;
  });

  it('seeds the first two tests on first load and persists them', () => {
    const cases = loadCustomCases(problem);

    expect(cases.map((c) => [c.input, c.source])).toEqual([
      ['[2,7,11,15],9', 'seed'],
      ['[3,2,4],6', 'seed'],
    ]);
    expect(new Set(cases.map((c) => c.id)).size).toBe(2);
    expect(JSON.parse(storage().getItem('custom-tests-v1:two-sum')!)).toEqual(cases);
    expect(loadCustomCases(problem)).toEqual(cases);
  });

  it('seeds nothing for a problem without tests', () => {
    expect(loadCustomCases({ id: 'empty' })).toEqual([]);
    expect(storage().getItem('custom-tests-v1:empty')).toBe('[]');
  });

  it('does not reseed after the user deletes every case', () => {
    loadCustomCases(problem);
    saveCustomCases(problem.id, []);

    expect(loadCustomCases(problem)).toEqual([]);
  });

  it('round-trips cases per problem', () => {
    const cases: CustomCase[] = [
      { id: 'a', input: '[1],1', source: 'user' },
      { id: 'b', input: '[],0', source: 'ai', why: 'empty array' },
    ];
    saveCustomCases('two-sum', cases);
    saveCustomCases('other', [{ id: 'z', input: '1', source: 'user' }]);

    expect(loadCustomCases(problem)).toEqual(cases);
    expect(loadCustomCases({ id: 'other' })).toEqual([{ id: 'z', input: '1', source: 'user' }]);
  });

  it('keeps at most 20 cases', () => {
    const many: CustomCase[] = Array.from({ length: 25 }, (_, i) => ({ id: `c${i}`, input: `${i}`, source: 'user' }));
    saveCustomCases('two-sum', many);

    const loaded = loadCustomCases(problem);
    expect(loaded).toHaveLength(20);
    expect(loaded[19].id).toBe('c19');
  });

  it('treats corrupt JSON as empty', () => {
    storage().setItem('custom-tests-v1:two-sum', '{not json');

    expect(loadCustomCases(problem)).toEqual([]);
  });

  it('drops malformed and duplicate entries', () => {
    storage().setItem(
      'custom-tests-v1:two-sum',
      JSON.stringify([
        { id: 'ok', input: '1', source: 'user', why: '' },
        { id: 'ok', input: '2', source: 'user' },
        { id: '', input: '3', source: 'user' },
        { id: 'no-input', source: 'user' },
        { id: 'bad-source', input: '4', source: 'model' },
        { id: 'bad-why', input: '5', source: 'ai', why: 7 },
        null,
        'text',
      ])
    );

    expect(loadCustomCases(problem)).toEqual([
      { id: 'ok', input: '1', source: 'user' },
      { id: 'bad-why', input: '5', source: 'ai' },
    ]);
  });

  it('swallows storage errors on write and read', () => {
    storage().setItem = () => {
      throw new Error('QuotaExceededError');
    };
    expect(() => saveCustomCases('two-sum', [{ id: 'a', input: '1', source: 'user' }])).not.toThrow();
    expect(loadCustomCases(problem)).toHaveLength(2);

    storage().getItem = () => {
      throw new Error('SecurityError');
    };
    expect(loadCustomCases(problem)).toEqual([]);
  });

  it('does nothing without a window', () => {
    delete (global as any).window;

    expect(loadCustomCases(problem)).toEqual([]);
    expect(() => saveCustomCases('two-sum', [])).not.toThrow();
  });

  it('generates distinct ids', () => {
    const ids = new Set(Array.from({ length: 200 }, () => newCaseId()));
    expect(ids.size).toBe(200);
  });
});
