/**
 * list 返回的对象归调用方所有：改它不会改到存储，也不会改到别人的 list。
 */
import { createStore } from '../../src/lib/opslab/store';
import { createScheme, Registry, type ResourceDefinition } from '../../src/lib/opslab/apiserver';

const PODS: ResourceDefinition = {
  group: '', version: 'v1', resource: 'pods', singular: 'pod', kind: 'Pod',
  namespaced: true, shortNames: ['po'],
};

function setup() {
  let uid = 0;
  const registry = new Registry({
    store: createStore(),
    scheme: createScheme([PODS]),
    now: () => Date.parse('2026-01-01T00:00:00Z'),
    uid: () => `uid-${++uid}`,
  });
  registry.create(PODS, 'default', {
    apiVersion: 'v1', kind: 'Pod',
    metadata: { name: 'web', labels: { app: 'web' } },
    spec: { containers: [{ name: 'app', image: 'nginx:1.0' }] },
  });
  return registry;
}

describe('Registry.list', () => {
  it('stamps the resourceVersion on each item', () => {
    const registry = setup();
    const [item] = registry.list(PODS, { namespace: 'default' }).items;
    expect(item.metadata.resourceVersion).toBe('1');
  });

  it('hands out objects the caller can mutate freely', () => {
    const registry = setup();
    const [first] = registry.list(PODS, { namespace: 'default' }).items;
    first.metadata.labels!.app = 'changed';
    first.metadata.resourceVersion = '999';
    (first.spec as any).containers[0].image = 'evil:latest';

    const [again] = registry.list(PODS, { namespace: 'default' }).items;
    expect(again).not.toBe(first);
    expect(again.metadata.labels).toEqual({ app: 'web' });
    expect(again.metadata.resourceVersion).toBe('1');
    expect((again.spec as any).containers[0].image).toBe('nginx:1.0');
    expect(registry.get(PODS, 'default', 'web').metadata.labels).toEqual({ app: 'web' });
  });

  it('hands out private objects for historical reads too', () => {
    const registry = setup();
    const [old] = registry.list(PODS, { namespace: 'default', resourceVersion: '1' }).items;
    old.metadata.labels!.app = 'changed';
    const [again] = registry.list(PODS, { namespace: 'default', resourceVersion: '1' }).items;
    expect(again.metadata.labels).toEqual({ app: 'web' });
  });
});
