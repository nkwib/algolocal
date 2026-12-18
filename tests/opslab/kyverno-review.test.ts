/**
 * reviewWithKyverno 先读策略，再看控制面在不在。
 */
import { reviewWithKyverno, type KyvernoContext } from '../../src/lib/opslab/admission';
import type { KubeObject, ResourceDefinition } from '../../src/lib/opslab/apiserver';

const PODS = {
  group: '', version: 'v1', resource: 'pods', kind: 'Pod', namespaced: true,
} as ResourceDefinition;

const POD = {
  apiVersion: 'v1', kind: 'Pod',
  metadata: { name: 'web', namespace: 'shop' },
  spec: { containers: [{ name: 'app', image: 'nginx' }] },
} as KubeObject;

const REQUIRE_OWNER = {
  apiVersion: 'kyverno.io/v1', kind: 'ClusterPolicy',
  metadata: { name: 'require-owner' },
  spec: {
    rules: [{
      name: 'owner-label',
      match: { any: [{ resources: { kinds: ['Pod'] } }] },
      validate: { message: 'owner label required', pattern: { metadata: { labels: { owner: '?*' } } } },
    }],
  },
} as unknown as KubeObject;

function context(policies: KubeObject[], installed: boolean) {
  const stub = {
    policies: jest.fn(() => policies),
    installed: jest.fn(() => installed),
    verifyImage: jest.fn(() => false),
  } satisfies KyvernoContext;
  return stub;
}

const review = (ctx: KyvernoContext) =>
  reviewWithKyverno(ctx, { definition: PODS, object: POD, namespace: 'shop' });

describe('reviewWithKyverno', () => {
  it('skips the control plane lookup when there are no policies', () => {
    const ctx = context([], true);
    expect(review(ctx)).toEqual({ warnings: [] });
    expect(ctx.installed).not.toHaveBeenCalled();
  });

  it('does not enforce policies while the control plane is down', () => {
    const ctx = context([REQUIRE_OWNER], false);
    expect(review(ctx)).toEqual({ warnings: [] });
    expect(ctx.installed).toHaveBeenCalledTimes(1);
  });

  it('enforces policies while the control plane is up', () => {
    const ctx = context([REQUIRE_OWNER], true);
    expect(review(ctx).denied).toMatch(/owner label required/);
    expect(ctx.policies).toHaveBeenCalledTimes(1);
  });
});
