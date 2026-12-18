/**
 * ops 关卡的静态检查：只读 projects/projects.json，不要 CLI 产物，所以在 fast 里。
 * 反向验证（参考解全绿、什么都不做要挂）在 stages-<k>.slow.test.ts。
 */
import fs from 'node:fs';
import path from 'node:path';
import type { EngineeringProject } from '../../src/lib/engineering/types';

const PROJECTS: EngineeringProject[] = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../../projects/projects.json'), 'utf8')
);
const OPS_PROJECTS = PROJECTS.filter((project) => project.workspace?.kind === 'ops');

describe('ops 关卡的反向验证', () => {
  it('至少有一个 ops 项目', () => {
    expect(OPS_PROJECTS.length).toBeGreaterThan(0);
  });

  for (const project of OPS_PROJECTS) {
    describe(project.id, () => {
      project.stages.forEach((stage, index) => {
        it(`第 ${index + 1} 关 ${stage.id}：写了参考命令`, () => {
          expect(stage.ops?.referenceCommands?.length ?? 0).toBeGreaterThan(0);
        });
      });
    });
  }
});
