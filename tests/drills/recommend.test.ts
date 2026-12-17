/**
 * Stats 卡片与推荐器的契约：
 * 推荐器返回的每个字段都必须是 UI 可以直接消费的目录内容（PR2 目录：两条 drill），
 * 没有证据时给出 baseline，干净完成给出 stretch（达标）或 none（未达标），
 * 跳过给出 24 小时锁定期。
 */

import { DRILL_CATALOGUE, getDrillDefinition } from '../../src/lib/drills/definitions';
import { recommendDrill } from '../../src/lib/drills/selector';
import type { DrillProgress } from '../../src/lib/drills/types';

const NOW = Date.parse('2026-12-17T10:00:00Z');

function buildProgress(drillId: string, steps: string[], extra: Partial<DrillProgress> = {}): DrillProgress {
  const def = getDrillDefinition(drillId)!;
  return {
    drillId,
    revision: 1,
    currentStepId: 'transfer',
    startedAt: '2026-12-17T09:00:00.000Z',
    updatedAt: '2026-12-17T09:30:00.000Z',
    steps: Object.fromEntries(
      def.steps.map((s) => [
        s.id,
        {
          attempts: steps.includes(s.id)
            ? [
                {
                  ts: '2026-12-17T09:10:00.000Z',
                  stepId: s.id,
                  codeHash: 'hash-clean',
                  passedCases: 4,
                  totalCases: 4,
                  allPassed: true,
                  outcomes: s.probe
                    ? ({ reachable: true, shortest: true } as Record<string, boolean>)
                    : {},
                  assisted: false,
                },
              ]
            : [],
          aidRevealed: false,
          hintsRevealed: 0,
          ordinaryPassedAt: steps.includes(s.id) ? '2026-12-17T09:10:00.000Z' : null,
          stepPassedAt: steps.includes(s.id) ? '2026-12-17T09:10:00.000Z' : null,
          completedMode: steps.includes(s.id) ? 'unassisted' : null,
          budget: { last: null, passedAt: null },
        },
      ])
    ),
    skippedAt: null,
    completedAt: null,
    ...extra,
  };
}

describe('the Stats card recommendation contract', () => {
  it('no history yields a baseline drill from the catalogue', () => {
    const rec = recommendDrill([], () => [], () => null, NOW);
    expect(rec.kind).toBe('baseline');
    expect(DRILL_CATALOGUE.map((d) => d.id)).toContain(rec.drillId);
    const def = getDrillDefinition(rec.drillId!);
    // startStep 必须指到目录里真实存在的步骤
    expect(def!.steps.some((s) => s.id === rec.startStepId)).toBe(true);
  });

  it('completion with three unassisted passes yields a stretch from the catalogue', () => {
    const remed = buildProgress('drill-sp-shortest-route', ['diagnose', 'practice', 'transfer'], {
      completedAt: '2026-12-17T09:20:00.000Z',
    });
    const rec = recommendDrill([], () => [], (id) => (id === remed.drillId ? remed : null), NOW);
    expect(rec.kind).toBe('stretch');
    expect(DRILL_CATALOGUE.map((d) => d.id)).toContain(rec.drillId);
    const def = getDrillDefinition(rec.drillId!);
    expect(def!.steps.some((s) => s.id === rec.startStepId)).toBe(true);
  });

  it('completion below the stretch threshold yields nothing to build', () => {
    // 只有 diagnose 一步完成：1 次通过、1 道题，不达标
    const remed = buildProgress('drill-sp-shortest-route', ['diagnose'], {
      completedAt: '2026-12-17T09:20:00.000Z',
    });
    const rec = recommendDrill([], () => [], (id) => (id === remed.drillId ? remed : null), NOW);
    expect(rec.kind).toBe('none');
    expect(rec.reasonKey).toBe('no-drill-needed');
    expect(rec.drillId).toBeNull();
  });

  it('a skip locks the build action for the configured window', () => {
    const remed = buildProgress('drill-sp-shortest-route', ['diagnose', 'practice'], {
      skippedAt: '2026-12-17T10:00:00.000Z',
    });
    const within = recommendDrill([], () => [], (id) => (id === remed.drillId ? remed : null), NOW + 60 * 60 * 1000);
    expect(within.kind).toBe('skipped');
    expect(within.evidence.nextAllowedAt).toBe(NOW + 24 * 60 * 60 * 1000);

    const after = recommendDrill([], () => [], (id) => (id === remed.drillId ? remed : null), NOW + 25 * 60 * 60 * 1000);
    expect(after.kind).not.toBe('skipped');
  });
});
