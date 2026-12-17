/**
 * 推荐器的确定性选择规则（PR2：remediation + stretch）。
 *
 * 证据按「不同的 curated probe」计数，每个 probe 只取最近的 eligible 结果
 * （assisted 的尝试不算证据）。同样的命名失败模式出现两次、
 * 且发生在两个不同的 probe 上，才允许给出具体的诊断。
 * 一个 probe 或只有旧统计记录，只能提示话题，不能点名误区。
 * stretch 需要 >= 3 次无辅助通过、分布在 >= 2 道不同的题上，
 * 且优先级低于已命名的具体诊断。
 */

import { recommendDrill } from '../../src/lib/drills/selector';
import type { DrillProgress } from '../../src/lib/drills/types';
import { DRILL_CATALOGUE } from '../../src/lib/drills/definitions';

const REMEDIATION_ID = 'drill-sp-shortest-route';
const STRETCH_ID = 'drill-sp-stretch-constraints';
const STEP_IDS = ['diagnose', 'practice', 'transfer'];
const PID = {
  diagnose: 'drill-sp-probe-route',
  practice: 'drill-sp-probe-weighted',
  transfer: 'drill-sp-transfer-harbor',
};

const F_SHORT = { reachable: true, shortest: false };
const F_REV = { reachable: false, shortest: true };
const PASS = { reachable: true, shortest: true };

type FakeAttempt = {
  ts: string;
  assisted?: boolean;
  outcomes: Record<string, boolean>;
  allPassed?: boolean;
};

function att(stepId: string, a: FakeAttempt) {
  const allPassed = a.allPassed ?? Object.values(a.outcomes).every(Boolean);
  return {
    ts: a.ts,
    stepId,
    codeHash: `hash-${a.ts}`,
    passedCases: allPassed ? 4 : 1,
    totalCases: 4,
    allPassed,
    outcomes: a.outcomes,
    assisted: a.assisted ?? false,
  };
}

function progressWith(
  steps: Record<string, FakeAttempt[]>,
  extra: Partial<DrillProgress> = {}
): DrillProgress {
  const progress: DrillProgress = {
    drillId: REMEDIATION_ID,
    revision: 1,
    currentStepId: 'diagnose',
    startedAt: '2026-12-17T10:00:00.000Z',
    updatedAt: '2026-12-17T10:30:00.000Z',
    steps: Object.fromEntries(
      STEP_IDS.map((id) => [
        id,
        {
          attempts: (steps[id] ?? []).map((a) => att(id, a)),
          aidRevealed: (steps[id] ?? []).some((a) => a.assisted),
          hintsRevealed: 0,
          ordinaryPassedAt: null,
          stepPassedAt: null,
          completedMode: null,
          budget: { last: null, passedAt: null },
        },
      ])
    ),
    skippedAt: null,
    completedAt: null,
  };
  // 补默认值之外的显式完成状态
  for (const [id, list] of Object.entries(steps)) {
    const allPassedList = list.filter((a) => a.allPassed ?? Object.values(a.outcomes).every(Boolean));
    if (allPassedList.length > 0) {
      const first = allPassedList[0];
      progress.steps[id].ordinaryPassedAt = first.ts;
      progress.steps[id].stepPassedAt = first.ts;
      progress.steps[id].completedMode = first.assisted ? 'assisted' : 'unassisted';
    }
  }
  return { ...progress, ...extra };
}

function stretchProgressWith(extra: Partial<DrillProgress> = {}): DrillProgress {
  return {
    drillId: STRETCH_ID,
    revision: 1,
    currentStepId: 'diagnose',
    startedAt: null,
    updatedAt: '2026-12-17T10:00:00.000Z',
    steps: Object.fromEntries(
      STEP_IDS.map((id) => [
        id,
        {
          attempts: [],
          aidRevealed: false,
          hintsRevealed: 0,
          ordinaryPassedAt: null,
          stepPassedAt: null,
          completedMode: null,
          budget: { last: null, passedAt: null },
        },
      ])
    ),
    skippedAt: null,
    completedAt: null,
    ...extra,
  };
}

function noTags(_problemId: string): string[] {
  return [];
}

const NOW = Date.parse('2026-12-17T12:00:00Z');

function rec(
  events: Array<{ problemId: string; allPassed: boolean }>,
  remediation: DrillProgress | null,
  nowMs: number = NOW,
  stretch: DrillProgress | null = null
) {
  return recommendDrill(
    events,
    noTags,
    (id) => {
      if (id === REMEDIATION_ID) return remediation;
      if (id === STRETCH_ID) return stretch;
      return null;
    },
    nowMs
  );
}

describe('the drill selector', () => {
  it('with no history returns the baseline drill and names the missing evidence', () => {
    const r = rec([], null);
    expect(r.kind).toBe('baseline');
    expect(r.drillId).toBe(REMEDIATION_ID);
    expect(r.reasonKey).toBe('no-evidence');
    expect(r.startStepId).toBe('diagnose');
  });

  it('treats ten fresh edits on one probe as a single evidence point, not a diagnosis', () => {
    const attempts: FakeAttempt[] = Array.from({ length: 10 }, (_, i) => ({
      ts: new Date(NOW - (10 - i) * 60_000).toISOString(),
      outcomes: { ...F_SHORT },
    }));
    const r = rec([], progressWith({ diagnose: attempts }));
    expect(r.kind).toBe('topic');
    expect(r.reasonKey).toBe('one-probe-pattern');
    expect(r.evidence.oneProbeId).toBe(PID.diagnose);
    expect(r.evidence.matchingProbeIds).toHaveLength(1);
  });

  it('the same named pattern on two distinct probes produces a remediation', () => {
    const progress = progressWith({
      diagnose: [{ ts: '2026-12-17T10:00:00.000Z', outcomes: { ...F_SHORT } }],
      practice: [
        { ts: '2026-12-17T10:05:00.000Z', outcomes: { ...F_SHORT } },
        // 提示曝光后的通过不能顶掉干净的失败记录
        { ts: '2026-12-17T10:10:00.000Z', outcomes: { ...PASS }, assisted: true, allPassed: true },
      ],
    });
    const r = rec([], progress);
    expect(r.kind).toBe('remediation');
    expect(r.reasonKey).toBe('probes-match');
    expect(r.evidence.matchingProbeIds.sort()).toEqual([PID.diagnose, PID.practice].sort());
    expect(r.startStepId).toBe('diagnose');
  });

  it('a later clean correction clears the stale probe failure', () => {
    const progress = progressWith({
      diagnose: [
        { ts: '2026-12-17T10:00:00.000Z', outcomes: { ...F_SHORT } },
        // 没动辅助、换了代码：eligible 结果是最近一次
        { ts: '2026-12-17T10:08:00.000Z', outcomes: { ...PASS }, allPassed: true },
      ],
      practice: [{ ts: '2026-12-17T10:01:00.000Z', outcomes: { ...F_SHORT } }],
    });
    const r = rec([], progress);
    expect(r.kind).toBe('topic');
    expect(r.reasonKey).toBe('one-probe-pattern');
    expect(r.evidence.oneProbeId).toBe(PID.practice);
    expect(r.evidence.matchingProbeIds).toEqual([PID.practice]);
  });

  it('does not count the reverse failure pattern as the same diagnosis', () => {
    const progress = progressWith({
      diagnose: [{ ts: '2026-12-17T10:00:00.000Z', outcomes: { ...F_SHORT } }],
      practice: [{ ts: '2026-12-17T10:05:00.000Z', outcomes: { ...F_REV } }],
    });
    const r = rec([], progress);
    expect(r.kind).toBe('topic');
    expect(r.reasonKey).toBe('one-probe-pattern');
    expect(r.evidence.matchingProbeIds).toEqual([PID.diagnose]);
  });

  it('legacy history may suggest a topic but cannot name a misconception', () => {
    const events = [
      { problemId: 'minimum-critical-path-cost', allPassed: true },
      { problemId: 'minimum-critical-path-cost', allPassed: false },
      { problemId: 'minimum-critical-path-cost', allPassed: false },
      { problemId: 'minimum-critical-path-cost', allPassed: false },
    ];
    const tags = (id: string) => (id === 'minimum-critical-path-cost' ? ['shortest-path', 'graph'] : []);
    const r = recommendDrill(events, tags, () => null, NOW);
    expect(r.kind).toBe('topic');
    expect(r.reasonKey).toBe('legacy-topic');
    expect(r.evidence.legacyCount).toBe(4);
    expect(r.evidence.legacyPassed).toBe(1);
  });

  it('a skip suppresses even a matching diagnosis for 24 hours, then it returns', () => {
    const progress = progressWith(
      {
        diagnose: [{ ts: '2026-12-17T10:00:00.000Z', outcomes: { ...F_SHORT } }],
        practice: [{ ts: '2026-12-17T10:05:00.000Z', outcomes: { ...F_SHORT } }],
      },
      { skippedAt: '2026-12-17T10:30:00.000Z' }
    );
    const withinLockout = rec([], progress, Date.parse('2026-12-17T11:00:00Z'));
    expect(withinLockout.kind).toBe('skipped');
    expect(withinLockout.evidence.nextAllowedAt).toBe(Date.parse('2026-12-18T10:30:00Z'));
    const afterLockout = rec([], progress, Date.parse('2026-12-18T11:00:00Z'));
    expect(afterLockout.kind).toBe('remediation');
  });

  it('an unfinished drill with no failures stays resumable', () => {
    const progress = progressWith({
      diagnose: [{ ts: '2026-12-17T10:00:00.000Z', outcomes: { ...PASS }, allPassed: true }],
    });
    progress.currentStepId = 'practice';
    const r = rec([], progress);
    expect(r.kind).toBe('none');
    expect(r.reasonKey).toBe('resume');
    expect(r.startStepId).toBe('practice');
    expect(r.drillId).toBe(REMEDIATION_ID);
  });

  it('three unassisted passes across two distinct legacy problems unlock a stretch', () => {
    const events = [
      { problemId: 'p1', allPassed: true },
      { problemId: 'p1', allPassed: true },
      { problemId: 'p2', allPassed: true },
    ];
    const tags = (id: string) => ['shortest-path'];
    const r = recommendDrill(events, tags, () => null, NOW);
    expect(r.kind).toBe('stretch');
    expect(r.drillId).toBe(STRETCH_ID);
    expect(r.reasonKey).toBe('stretch-ready');
    expect(r.startStepId).toBe('diagnose');
    expect(r.evidence.stretchPasses).toBe(3);
    expect(r.evidence.stretchDistinct).toBe(2);
  });

  it('ten clean legacy passes on one problem do not unlock a stretch', () => {
    const events = Array.from({ length: 10 }, (_, i) => ({
      problemId: 'p1',
      allPassed: true,
    }));
    const tags = (id: string) => ['shortest-path'];
    const r = recommendDrill(events, tags, () => null, NOW);
    expect(r.kind).toBe('baseline');
    expect(r.evidence.stretchDistinct).toBe(1);
  });

  it('completing the remediation drill with three unassisted passes yields a stretch', () => {
    const progress = progressWith(
      {
        diagnose: [{ ts: '2026-12-17T10:00:00.000Z', outcomes: { ...PASS }, allPassed: true }],
        practice: [{ ts: '2026-12-17T10:05:00.000Z', outcomes: { ...PASS }, allPassed: true }],
        transfer: [{ ts: '2026-12-17T10:10:00.000Z', outcomes: {}, allPassed: true }],
      },
      { completedAt: '2026-12-17T10:10:00.000Z' }
    );
    const r = rec([], progress);
    expect(r.kind).toBe('stretch');
    expect(r.drillId).toBe(STRETCH_ID);
    expect(r.evidence.stretchPasses).toBe(3);
    expect(r.evidence.stretchDistinct).toBe(3);
  });

  it('a completed stretch reports completion', () => {
    const stretchDone = stretchProgressWith({
      completedAt: '2026-12-17T11:00:00.000Z',
      startedAt: '2026-12-17T10:40:00.000Z',
    });
    const r = rec([], null, NOW, stretchDone);
    expect(r.kind).toBe('none');
    expect(r.reasonKey).toBe('stretch-completed');
    expect(r.drillId).toBeNull();
  });

  it('a skipped stretch stays skipped for the lockout window', () => {
    const events = [
      { problemId: 'p1', allPassed: true },
      { problemId: 'p1', allPassed: true },
      { problemId: 'p2', allPassed: true },
    ];
    const tags = (id: string) => ['shortest-path'];
    const skipped = stretchProgressWith({ skippedAt: '2026-12-17T11:00:00.000Z' });
    const r = recommendDrill(
      events,
      tags,
      (id) => (id === STRETCH_ID ? skipped : null),
      NOW
    );
    expect(r.kind).toBe('skipped');
    expect(r.drillId).toBe(STRETCH_ID);
  });

  it('a named diagnosis outranks a ready stretch', () => {
    const progress = progressWith({
      diagnose: [
        // 先干净通过（该步骤 completedMode = unassisted），
        // 之后又干干净净地退回老错误：最新 eligible 结果是失败
        { ts: '2026-12-17T10:00:00.000Z', outcomes: { ...PASS }, allPassed: true },
        { ts: '2026-12-17T10:08:00.000Z', outcomes: { ...F_SHORT } },
      ],
      practice: [
        { ts: '2026-12-17T10:05:00.000Z', outcomes: { ...F_SHORT } },
        { ts: '2026-12-17T10:09:00.000Z', outcomes: { ...PASS }, allPassed: true, assisted: true },
      ],
    });
    // diagnose 无辅助通过 + 两条 legacy 通过 = 3 次；同时两个 probe 都出现命名模式
    const events = [
      { problemId: 'p1', allPassed: true },
      { problemId: 'p2', allPassed: true },
    ];
    const tags = (id: string) => ['shortest-path'];
    const r = recommendDrill(events, tags, (id) => (id === REMEDIATION_ID ? progress : null), NOW);
    expect(r.kind).toBe('remediation');
  });

  it('never emits anything outside the catalogue', () => {
    const ids = [null as string | null, ...DRILL_CATALOGUE.map((d) => d.id)];
    const progress = progressWith({
      diagnose: [{ ts: '2026-12-17T10:00:00.000Z', outcomes: { ...F_SHORT } }],
      practice: [{ ts: '2026-12-17T10:05:00.000Z', outcomes: { ...F_SHORT } }],
    });
    const r = rec([], progress);
    expect(ids).toContain(r.drillId);
  });
});
