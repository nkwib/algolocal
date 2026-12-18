/**
 * 喂给 AI 的集群快照，用大集群的那几条：裁剪在一个 120 套服务的集群上真的生效。
 * 光建这个集群就要一秒多，从 aicontext.test.ts 拆出来，两个文件并行跑。
 */
import { buildOpsSnapshot, SNAPSHOT_LIMITS } from '../../src/lib/opslab/lab';
import { buildOpsContext } from '../../src/lib/server/opsPrompt';
import { bigWorld, build, command } from './aicontextWorld';

// 大集群建一次要好几秒，而用到它的用例只读快照、不改世界，所以整个文件共用一个
let bigCluster: ReturnType<typeof build> | undefined;
const buildBigCluster = () => (bigCluster ??= build(bigWorld(12, 10)));

describe('集群快照', () => {
  it('各项都有上限', async () => {
    const world = await buildBigCluster();
    const history = Array.from({ length: 30 }, (_, i) => command(`kubectl get pods # ${i}`, 0, 'x'.repeat(5000)));
    const snapshot = buildOpsSnapshot(world, { namespace: 'team-0', history });

    expect(snapshot.workloads.length).toBeLessThanOrEqual(40);
    expect(snapshot.problems.length).toBeLessThanOrEqual(25);
    expect(snapshot.events.length).toBeLessThanOrEqual(20);
    expect(snapshot.commands.length).toBeLessThanOrEqual(8);
    expect(snapshot.omitted.commands).toBe(22);
    for (const entry of snapshot.commands) {
      expect(entry.output.length).toBeLessThan(1400);
    }
  });

  /**
   * 这一条是这组测试存在的理由。
   *
   * 一个十二个命名空间、每个十套服务的集群，请求体必须远远低于 Next 的默认
   * 1mb —— 就算将来有人把 sizeLimit 改回默认值，功能也不该挂。
   */
  it('大集群下请求体远低于 1mb', async () => {
    const world = await buildBigCluster();
    const history = Array.from({ length: 40 }, (_, i) =>
      command(`kubectl describe pod pod-${i}`, i % 3 === 0 ? 1 : 0, 'z'.repeat(20000)));
    const files: Record<string, string> = {};
    for (let i = 0; i < 20; i += 1) files[`/root/infra/manifest-${i}.yaml`] = 'a'.repeat(30000);

    const snapshot = buildOpsSnapshot(world, { namespace: 'team-0', history, files });
    const payload = JSON.stringify({ messages: [{ role: 'user', content: '为什么起不来' }], context: { snapshot } });

    // 原始素材是好几 MB（20 个 30KB 的文件 + 40 条 20KB 的输出 + 几百个对象）
    expect(payload.length).toBeLessThan(200_000);
    // 也不能压过头压成空壳
    expect(snapshot.problems.length).toBeGreaterThan(0);
    expect(snapshot.commands.length).toBe(8);
    expect(snapshot.files.length).toBeGreaterThan(0);
  });
});

describe('复盘的上下文', () => {
  it('复盘的请求体同样远低于 1mb', async () => {
    const world = await buildBigCluster();
    const history = Array.from({ length: 200 }, (_, i) =>
      command(`kubectl describe pod pod-${i}`, i % 3 === 0 ? 1 : 0, 'z'.repeat(20000)));
    const files: Record<string, string> = {};
    for (let i = 0; i < 20; i += 1) files[`/root/infra/manifest-${i}.yaml`] = 'a'.repeat(30000);

    const snapshot = buildOpsSnapshot(world, {
      namespace: 'team-0', history, files, limits: SNAPSHOT_LIMITS.review,
    });
    const payload = JSON.stringify({ context: { snapshot } });

    expect(payload.length).toBeLessThan(200_000);
    expect(snapshot.commands).toHaveLength(50);
    expect(snapshot.problems.length).toBeGreaterThan(0);
  });
});

describe('快照不能把不健康的说成健康的', () => {
  it('被砍掉的异常对象单独报，不混进「省略的健康对象」', async () => {
    const world = await buildBigCluster();
    const snapshot = buildOpsSnapshot(world, { namespace: 'team-0' });
    expect(snapshot.omitted.problems).toBeGreaterThan(0);

    const text = buildOpsContext({ snapshot }, 'zh');
    expect(text).toContain(`还有 ${snapshot.omitted.problems} 个状态不正常的对象没列出来`);
    expect(text).toContain('不是全的');
    // 健康那句报的数不许把异常的算进去
    expect(text).toContain(`省略了 ${snapshot.omitted.objects} 个健康对象`);
    expect(snapshot.omitted.objects).toBeLessThan(snapshot.omitted.problems + snapshot.omitted.objects);
  });
});
