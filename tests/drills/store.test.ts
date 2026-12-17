/**
 * 自适应练习的本地进度存储
 *
 * PR1 只有一个 drill（drill-sp-shortest-route），三步：diagnose / practice / transfer。
 * 所有尝试、提示曝光和进度都放在同一个 localStorage key 里，
 * 不写入 practice-attempt-events-v1，普通练习的统计保持不动。
 */

import {
  DRILL_STORAGE_KEY,
  loadDrillProgress,
  loadDrillStore,
  markSkipped,
  recordAttempt,
  recordBudgetResult,
  recordHint,
  revealAid,
} from '../../src/lib/drills/store';

const DRILL_ID = 'drill-sp-shortest-route';
const STEP_IDS = ['diagnose', 'practice', 'transfer'];

function installFakeStorage() {
  const map = new Map<string, string>();
  const storage = {
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    setItem: (key: string, value: string) => {
      map.set(key, String(value));
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    clear: () => map.clear(),
    get length() {
      return map.size;
    },
    key: (index: number) => Array.from(map.keys())[index] ?? null,
  };
  (globalThis as any).window = { localStorage: storage, dispatchEvent: () => {} };
  return storage;
}

const FAIL_SHORT = { reachable: true, shortest: false };
const ALL_PASS = { reachable: true, shortest: true };

function attemptArgs(over: Record<string, any> = {}) {
  return {
    codeHash: 'hash-1',
    passedCases: 1,
    totalCases: 4,
    allPassed: false,
    outcomes: { ...FAIL_SHORT },
    ...over,
  };
}

beforeEach(() => {
  installFakeStorage();
});

describe('the drill progress store', () => {
  it('records a first attempt as unassisted', () => {
    const attempt = recordAttempt(DRILL_ID, STEP_IDS, 'diagnose', attemptArgs());
    expect(attempt.assisted).toBe(false);

    const progress = loadDrillProgress(DRILL_ID, STEP_IDS);
    expect(progress.steps.diagnose.attempts).toHaveLength(1);
    expect(progress.steps.diagnose.attempts[0].assisted).toBe(false);
    expect(progress.steps.diagnose.stepPassedAt).toBeNull();
    expect(progress.startedAt).toBeTruthy();
    expect(progress.completedAt).toBeNull();
  });

  it('a pass after a reveal is recorded assisted', () => {
    recordAttempt(DRILL_ID, STEP_IDS, 'diagnose', attemptArgs());
    revealAid(DRILL_ID, STEP_IDS, 'diagnose');

    const attempt = recordAttempt(
      DRILL_ID,
      STEP_IDS,
      'diagnose',
      attemptArgs({ allPassed: true, passedCases: 4, outcomes: { ...ALL_PASS } })
    );
    expect(attempt.assisted).toBe(true);
  });

  it('a reloaded store keeps the reveal sticky', () => {
    recordAttempt(DRILL_ID, STEP_IDS, 'practice', attemptArgs());
    expect(recordHint(DRILL_ID, STEP_IDS, 'practice')).toBe(1);

    // 重新从 localStorage 读一遍，等于刷新页面
    const reloaded = loadDrillProgress(DRILL_ID, STEP_IDS);
    expect(reloaded.steps.practice.attempts).toHaveLength(1);
    expect(reloaded.steps.practice.aidRevealed).toBe(true);
    expect(reloaded.steps.practice.hintsRevealed).toBe(1);

    const afterReload = recordAttempt(
      DRILL_ID,
      STEP_IDS,
      'practice',
      attemptArgs({ allPassed: true, passedCases: 4, outcomes: { ...ALL_PASS } })
    );
    expect(afterReload.assisted).toBe(true);
  });

  it('the first pass fixes the completion mode and later passes do not change it', () => {
    recordAttempt(DRILL_ID, STEP_IDS, 'transfer', attemptArgs());
    const firstPass = recordAttempt(
      DRILL_ID,
      STEP_IDS,
      'transfer',
      attemptArgs({ allPassed: true, passedCases: 4, outcomes: { ...ALL_PASS } })
    );
    expect(firstPass.assisted).toBe(false);

    revealAid(DRILL_ID, STEP_IDS, 'transfer');
    recordAttempt(
      DRILL_ID,
      STEP_IDS,
      'transfer',
      attemptArgs({ allPassed: true, passedCases: 4, outcomes: { ...ALL_PASS } })
    );

    const progress = loadDrillProgress(DRILL_ID, STEP_IDS);
    expect(progress.steps.transfer.completedMode).toBe('unassisted');
    expect(progress.steps.transfer.stepPassedAt).toBe(firstPass.ts);
  });

  it('advances to the next step and sets completedAt when every step passes', () => {
    for (const stepId of STEP_IDS) {
      recordAttempt(DRILL_ID, STEP_IDS, stepId, attemptArgs());
      recordAttempt(
        DRILL_ID,
        STEP_IDS,
        stepId,
        attemptArgs({ allPassed: true, passedCases: 4, outcomes: { ...ALL_PASS } })
      );
    }

    const progress = loadDrillProgress(DRILL_ID, STEP_IDS);
    expect(progress.currentStepId).toBe('transfer');
    expect(progress.completedAt).toBeTruthy();
  });

  it('keeps skippedAt across a reload', () => {
    markSkipped(DRILL_ID, STEP_IDS);
    const reloaded = loadDrillProgress(DRILL_ID, STEP_IDS);
    expect(reloaded.skippedAt).toBeTruthy();
    const rawStore = loadDrillStore();
    expect((globalThis as any).window.localStorage.getItem(DRILL_STORAGE_KEY)).not.toBeNull();
    expect(rawStore[DRILL_ID].skippedAt).toBe(reloaded.skippedAt);
  });
});

describe('budget-judged steps (PR2)', () => {
  it('a judge step completes only when the tests and the budget both pass', () => {
    recordAttempt(
      DRILL_ID,
      STEP_IDS,
      'practice',
      attemptArgs({ allPassed: true, passedCases: 4, outcomes: { ...ALL_PASS } }),
      ['practice']
    );
    let progress = loadDrillProgress(DRILL_ID, STEP_IDS);
    expect(progress.steps.practice.ordinaryPassedAt).toBeTruthy();
    expect(progress.steps.practice.stepPassedAt).toBeNull();

    recordBudgetResult(
      DRILL_ID,
      STEP_IDS,
      'practice',
      { measured: 10, limit: 100, ok: true, correct: true, codeHash: 'hash-2' },
      ['practice']
    );
    progress = loadDrillProgress(DRILL_ID, STEP_IDS);
    expect(progress.steps.practice.stepPassedAt).toBeTruthy();
  });

  it('an over-budget run leaves the step unfinished', () => {
    recordAttempt(
      DRILL_ID,
      STEP_IDS,
      'practice',
      attemptArgs({ allPassed: true, passedCases: 4, outcomes: { ...ALL_PASS } }),
      ['practice']
    );
    recordBudgetResult(
      DRILL_ID,
      STEP_IDS,
      'practice',
      { measured: 999, limit: 100, ok: false, correct: true, codeHash: 'hash-2' },
      ['practice']
    );
    const progress = loadDrillProgress(DRILL_ID, STEP_IDS);
    expect(progress.steps.practice.stepPassedAt).toBeNull();
    expect(progress.steps.practice.budget.last?.ok).toBe(false);
  });

  it('a budget pass alone does not complete the step', () => {
    recordBudgetResult(
      DRILL_ID,
      STEP_IDS,
      'practice',
      { measured: 10, limit: 100, ok: true, correct: true, codeHash: 'hash-2' },
      ['practice']
    );
    const progress = loadDrillProgress(DRILL_ID, STEP_IDS);
    expect(progress.steps.practice.budget.passedAt).toBeTruthy();
    expect(progress.steps.practice.stepPassedAt).toBeNull();
  });

  it('keeps legacy records readable by backfilling ordinaryPassedAt', () => {
    // 模拟 PR1 落盘的数据：没有 ordinaryPassedAt / budget 字段
    const legacyRaw = {
      drillId: DRILL_ID,
      revision: 1,
      currentStepId: 'practice',
      startedAt: '2026-12-17T09:00:00.000Z',
      updatedAt: '2026-12-17T09:30:00.000Z',
      steps: {
        diagnose: {
          attempts: [],
          aidRevealed: false,
          hintsRevealed: 0,
          stepPassedAt: '2026-12-17T09:10:00.000Z',
          completedMode: 'unassisted',
        },
        practice: { attempts: [], aidRevealed: false, hintsRevealed: 0, stepPassedAt: null, completedMode: null },
        transfer: { attempts: [], aidRevealed: false, hintsRevealed: 0, stepPassedAt: null, completedMode: null },
      },
      skippedAt: null,
      completedAt: null,
    };
    const rawStore = { [DRILL_ID]: legacyRaw };
    (globalThis as any).window.localStorage.setItem(DRILL_STORAGE_KEY, JSON.stringify(rawStore));

    const progress = loadDrillProgress(DRILL_ID, STEP_IDS);
    expect(progress.steps.diagnose.stepPassedAt).toBe('2026-12-17T09:10:00.000Z');
    expect(progress.steps.diagnose.ordinaryPassedAt).toBe('2026-12-17T09:10:00.000Z');
    expect(progress.steps.diagnose.completedMode).toBe('unassisted');
    expect(progress.steps.diagnose.budget.last).toBeNull();
  });

  it('persists whether the over-budget answer was correct', () => {
    recordBudgetResult(
      DRILL_ID,
      STEP_IDS,
      'practice',
      { measured: 999, limit: 100, ok: false, correct: true, codeHash: 'hash-2' },
      ['practice']
    );
    expect(loadDrillProgress(DRILL_ID, STEP_IDS).steps.practice.budget.last?.correct).toBe(true);

    recordBudgetResult(
      DRILL_ID,
      STEP_IDS,
      'practice',
      { measured: 10, limit: 100, ok: false, correct: false, codeHash: 'hash-3' },
      ['practice']
    );
    expect(loadDrillProgress(DRILL_ID, STEP_IDS).steps.practice.budget.last?.correct).toBe(false);
  });

  it('infers correct for stored budget results that predate the field', () => {
    const last = (measured: number, ok: boolean) => ({
      ts: '2026-12-17T09:00:00.000Z',
      measured,
      limit: 100,
      ok,
      codeHash: 'h',
    });
    const step = (budgetLast: object) => ({
      attempts: [],
      aidRevealed: false,
      hintsRevealed: 0,
      stepPassedAt: null,
      completedMode: null,
      budget: { last: budgetLast, passedAt: null },
    });
    const raw = {
      [DRILL_ID]: {
        drillId: DRILL_ID,
        currentStepId: 'diagnose',
        steps: { diagnose: step(last(50, true)), practice: step(last(999, false)), transfer: step(last(50, false)) },
      },
    };
    (globalThis as any).window.localStorage.setItem(DRILL_STORAGE_KEY, JSON.stringify(raw));

    const steps = loadDrillProgress(DRILL_ID, STEP_IDS).steps;
    expect(steps.diagnose.budget.last?.correct).toBe(true);
    expect(steps.practice.budget.last?.correct).toBe(true);
    expect(steps.transfer.budget.last?.correct).toBe(false);
  });

  it('marks the step assisted when aid is revealed between the test pass and the budget pass', () => {
    recordAttempt(
      DRILL_ID,
      STEP_IDS,
      'practice',
      attemptArgs({ allPassed: true, passedCases: 4, outcomes: { ...ALL_PASS } }),
      ['practice']
    );
    recordBudgetResult(
      DRILL_ID,
      STEP_IDS,
      'practice',
      { measured: 999, limit: 100, ok: false, correct: true, codeHash: 'hash-2' },
      ['practice']
    );
    recordHint(DRILL_ID, STEP_IDS, 'practice');
    recordBudgetResult(
      DRILL_ID,
      STEP_IDS,
      'practice',
      { measured: 10, limit: 100, ok: true, correct: true, codeHash: 'hash-3' },
      ['practice']
    );
    const step = loadDrillProgress(DRILL_ID, STEP_IDS).steps.practice;
    expect(step.stepPassedAt).toBeTruthy();
    expect(step.completedMode).toBe('assisted');
  });

  it('keeps an unassisted completion when no aid was revealed before the budget pass', () => {
    recordAttempt(
      DRILL_ID,
      STEP_IDS,
      'practice',
      attemptArgs({ allPassed: true, passedCases: 4, outcomes: { ...ALL_PASS } }),
      ['practice']
    );
    recordBudgetResult(
      DRILL_ID,
      STEP_IDS,
      'practice',
      { measured: 10, limit: 100, ok: true, correct: true, codeHash: 'hash-3' },
      ['practice']
    );
    recordHint(DRILL_ID, STEP_IDS, 'practice');
    expect(loadDrillProgress(DRILL_ID, STEP_IDS).steps.practice.completedMode).toBe('unassisted');
  });
});

describe('updatedAt', () => {
  it('loads the stored updatedAt instead of the current time', () => {
    const raw = {
      [DRILL_ID]: { drillId: DRILL_ID, currentStepId: 'diagnose', updatedAt: '2026-12-17T09:30:00.000Z', steps: {} },
    };
    (globalThis as any).window.localStorage.setItem(DRILL_STORAGE_KEY, JSON.stringify(raw));
    expect(loadDrillProgress(DRILL_ID, STEP_IDS).updatedAt).toBe('2026-12-17T09:30:00.000Z');
  });

  it('falls back to now when the stored updatedAt is not a timestamp', () => {
    const raw = { [DRILL_ID]: { drillId: DRILL_ID, currentStepId: 'diagnose', updatedAt: 'garbage', steps: {} } };
    (globalThis as any).window.localStorage.setItem(DRILL_STORAGE_KEY, JSON.stringify(raw));
    expect(Number.isFinite(Date.parse(loadDrillProgress(DRILL_ID, STEP_IDS).updatedAt))).toBe(true);
  });
});
