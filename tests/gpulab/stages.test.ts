/**
 * 关卡的静态检查：只读 projects/projects.json，不跑世界，所以在 fast 里。
 * 反向验证（参考解全绿、起始代码必须挂）在 stages-<k>.slow.test.ts。
 */
import fs from 'node:fs';
import path from 'node:path';
import type { EngineeringProject, GpuStageSpec, ProjectStage } from '../../src/lib/engineering/types';

const PROJECTS: EngineeringProject[] = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../../projects/projects.json'), 'utf8')
);
const GPU_PROJECTS = PROJECTS.filter((project) => project.workspace?.kind === 'gpu');

for (const project of GPU_PROJECTS) {
  describe(project.id, () => {
    it('每一关都写了参考解与门槛', () => {
      for (const stage of project.stages) {
        const gpu = (stage as ProjectStage & { gpu?: GpuStageSpec }).gpu;
        expect(gpu).toBeDefined();
        expect(Object.keys(gpu?.referenceFiles ?? {}).length).toBeGreaterThan(0);
        expect((stage.gates ?? []).length).toBeGreaterThan(0);
      }
    });
  });
}
