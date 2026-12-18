// aicontext.test.ts 与 aicontext-big.test.ts 共用的世界
import { createOpsWorld } from '../../src/lib/opslab/lab';
import type { OpsWorldSpec } from '../../src/lib/engineering/types';
import type { CommandRecord } from '../../src/lib/labkit/machine';

export const APP_IMAGE = 'registry.corp.internal/app:1.0';
export const BAD_IMAGE = 'registry.corp.internal/app:broken';

/** 一个「大」集群：多命名空间、多工作负载，其中一部分是坏的 */
export function bigWorld(namespaceCount: number, perNamespace: number): OpsWorldSpec {
  const namespaces = ['default', 'kube-system'];
  for (let i = 0; i < namespaceCount; i += 1) namespaces.push(`team-${i}`);

  const objects: unknown[] = [];
  for (let i = 0; i < namespaceCount; i += 1) {
    for (let j = 0; j < perNamespace; j += 1) {
      const broken = j % 7 === 0;
      const name = `svc-${j}`;
      objects.push({
        apiVersion: 'apps/v1', kind: 'Deployment',
        metadata: { name, namespace: `team-${i}` },
        spec: {
          replicas: 2,
          selector: { matchLabels: { app: name } },
          template: {
            metadata: { labels: { app: name } },
            spec: {
              containers: [{
                name: 'app',
                image: broken ? BAD_IMAGE : APP_IMAGE,
                // 塞一堆环境变量，模拟真实 manifest 的体积
                env: Array.from({ length: 12 }, (_, k) => ({ name: `VAR_${k}`, value: 'x'.repeat(60) })),
              }],
            },
          },
        },
      });
      objects.push({
        apiVersion: 'v1', kind: 'Service',
        metadata: { name, namespace: `team-${i}` },
        spec: { selector: { app: name }, ports: [{ port: 80, targetPort: 8080 }] },
      });
      objects.push({
        apiVersion: 'v1', kind: 'ConfigMap',
        metadata: { name: `${name}-config`, namespace: `team-${i}` },
        data: { 'app.conf': 'y'.repeat(2000) },
      });
    }
  }

  return {
    namespaces,
    images: {
      [APP_IMAGE]: { pullMs: 10, startupMs: 10, readyAfterMs: 10 },
      // 坏镜像不在目录里 -> 拉不到 -> Pod 进 ImagePullBackOff
    },
    objects: objects as never,
  };
}

export async function build(spec: OpsWorldSpec) {
  const world = await createOpsWorld({ world: spec });
  await world.cluster.advanceBy(60_000);
  return world;
}

export const command = (text: string, code: number, out: string): CommandRecord => ({
  command: text, cwd: '/root', at: 0, code, stdout: out, stderr: code === 0 ? '' : out,
});
