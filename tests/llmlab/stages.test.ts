/**
 * llm-from-scratch 关卡的静态检查：只读 projects/projects.json，不起 Pyodide，所以在 fast 里。
 * 反向验证（参考解全绿、起始代码必须挂）在 stages-<k>.pyodide.test.ts。
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import type { EngineeringProject } from '../../src/lib/engineering/types';

const raw = JSON.parse(readFileSync(join(__dirname, '..', '..', 'projects', 'projects.json'), 'utf8'));
const list: EngineeringProject[] = Array.isArray(raw) ? raw : raw.projects;
const project = list.find((p) => p.id === 'llm-from-scratch')!;

describe('llm-from-scratch 的关卡', () => {
  it('项目本身是 train 形态，而且声明了世界', () => {
    expect(project.workspace?.kind).toBe('train');
    expect((project.workspace as { world?: unknown }).world).toBeTruthy();
    expect(project.stages.length).toBeGreaterThan(0);
  });

  it.each(project.stages.map((s, i) => [i + 1, s.id, s] as const))(
    '第 %i 关 %s：每一关都要有起始代码、参考解、用例与门槛',
    (_i, _id, stage) => {
      expect(Object.keys(stage.train?.files ?? {}).length).toBeGreaterThan(0);
      expect(Object.keys(stage.train?.referenceFiles ?? {}).length).toBeGreaterThan(0);
      expect((stage.specs ?? []).length).toBeGreaterThan(0);
      expect((stage.gates ?? []).length).toBeGreaterThan(0);
      // 双语，两边都不能空
      for (const field of ['title', 'goal', 'primer'] as const) {
        expect(stage[field].zh.length).toBeGreaterThan(10);
        expect(stage[field].en.length).toBeGreaterThan(10);
      }
      // 参考解与起始代码必须**不一样** —— 一样的话反向验证是空转的
      expect(JSON.stringify(stage.train?.referenceFiles))
        .not.toBe(JSON.stringify(stage.train?.files));
    }
  );

  it('门槛一条都不许读墙钟', () => {
    for (const stage of project.stages) {
      for (const gate of stage.gates ?? []) {
        expect(gate.metric.startsWith('llm.timing.')).toBe(false);
      }
    }
  });
});
