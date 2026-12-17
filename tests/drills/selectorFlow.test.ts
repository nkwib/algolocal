/**
 * 推荐器 + 真实 store 的端到端流程：
 * remediation 完成 -> stretch -> stretch 完成，每一步都经由 recordAttempt / recordBudgetResult 落盘。
 * 时间用 fake timers 推进，保证每次记录的 ts 严格递增。
 */

import { recommendDrill } from '../../src/lib/drills/selector';
import {
  loadDrillProgress,
  markSkipped,
  recordAttempt,
  recordBudgetResult,
  revealAid,
} from '../../src/lib/drills/store';

const R = 'drill-sp-shortest-route';
const S = 'drill-sp-stretch-constraints';
const STEPS = ['diagnose', 'practice', 'transfer'];
const BUDGET = ['practice', 'transfer'];
const PASS = { reachable: true, shortest: true };
const MISS = { reachable: true, shortest: false };

function installFakeStorage() {
  const map = new Map<string, string>();
  (globalThis as any).window = {
    localStorage: {
      getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
      setItem: (k: string, v: string) => map.set(k, String(v)),
      removeItem: (k: string) => map.delete(k),
    },
    dispatchEvent: () => true,
  };
}

function tick() {
  jest.advanceTimersByTime(60_000);
}

function attempt(drillId: string, stepId: string, outcomes: Record<string, boolean>, allPassed: boolean) {
  tick();
  recordAttempt(
    drillId,
    STEPS,
    stepId,
    { codeHash: `${stepId}-${Date.now()}`, passedCases: allPassed ? 4 : 2, totalCases: 4, allPassed, outcomes },
    drillId === S ? BUDGET : []
  );
}

function budgetPass(stepId: string) {
  tick();
  recordBudgetResult(S, STEPS, stepId, { measured: 100, limit: 2000, ok: true, correct: true, codeHash: 'x' }, BUDGET);
}

function recommend() {
  return recommendDrill([], () => [], (id) => loadDrillProgress(id, STEPS), Date.now());
}

function completeRemediationCleanly() {
  attempt(R, 'diagnose', PASS, true);
  attempt(R, 'practice', PASS, true);
  attempt(R, 'transfer', {}, true);
}

beforeEach(() => {
  installFakeStorage();
  jest.useFakeTimers({ now: new Date('2026-12-17T08:00:00.000Z') });
});

afterEach(() => {
  jest.useRealTimers();
});

describe('remediation then stretch through the real store', () => {
  it('recommends the stretch until it is completed, then reports completion', () => {
    completeRemediationCleanly();
    expect(loadDrillProgress(R, STEPS).completedAt).toBeTruthy();

    let r = recommend();
    expect(r.kind).toBe('stretch');
    expect(r.startStepId).toBe('diagnose');

    attempt(S, 'diagnose', {}, true);
    r = recommend();
    expect(r.kind).toBe('stretch');
    expect(r.startStepId).toBe('practice');

    for (const stepId of BUDGET) {
      attempt(S, stepId, {}, true);
      budgetPass(stepId);
    }
    expect(loadDrillProgress(S, STEPS).completedAt).toBeTruthy();

    r = recommend();
    expect(r.kind).toBe('none');
    expect(r.reasonKey).toBe('stretch-completed');
    expect(r.drillId).toBeNull();
  });

  it('a completed remediation is not re-recommended from misses that preceded the completion', () => {
    for (const stepId of ['diagnose', 'practice']) {
      attempt(R, stepId, MISS, false);
      tick();
      revealAid(R, STEPS, stepId);
      attempt(R, stepId, PASS, true);
    }
    attempt(R, 'transfer', {}, true);
    expect(loadDrillProgress(R, STEPS).completedAt).toBeTruthy();

    const r = recommend();
    expect(r.kind).toBe('none');
    expect(r.reasonKey).toBe('no-drill-needed');
    expect(r.evidence.matchingProbeIds).toEqual([]);
  });

  it('a new clean miss on both probes after completion re-triggers the diagnosis', () => {
    completeRemediationCleanly();
    attempt(R, 'diagnose', MISS, false);
    attempt(R, 'practice', MISS, false);

    const r = recommend();
    expect(r.kind).toBe('remediation');
    expect(r.reasonKey).toBe('probes-match');
  });

  it('a skipped stretch that is not ready does not hide the topic cue', () => {
    attempt(R, 'diagnose', MISS, false);
    tick();
    markSkipped(S, STEPS);

    const r = recommend();
    expect(r.kind).toBe('topic');
    expect(r.reasonKey).toBe('one-probe-pattern');
  });
});
