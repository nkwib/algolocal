/**
 * The labkit kernel and the engineering clock run here on the path a browser takes:
 * every step yields with setTimeout(0), never setImmediate. The timers are jest's fake
 * ones (tests/harness/virtualTime.js), so a yield runs as soon as it is due and fake
 * time only moves when a test moves it.
 */
import type * as KernelModule from '../../src/lib/labkit/kernel';
import type * as ClockModule from '../../src/lib/engineering/clock';

/** 两个模块都在加载时抓 setTimeout，所以要先装好间谍再加载 */
function loadWithSpies() {
  const timeout = jest.spyOn(globalThis, 'setTimeout');
  const immediate = jest.spyOn(globalThis, 'setImmediate');
  let kernel!: typeof KernelModule;
  let clock!: typeof ClockModule;
  jest.isolateModules(() => {
    kernel = require('../../src/lib/labkit/kernel');
    clock = require('../../src/lib/engineering/clock');
  });
  return { kernel, clock, timeout, immediate };
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('virtual time on the browser path', () => {
  it('kernel settle and advanceBy yield with setTimeout(0) and no fake time passes', async () => {
    const { kernel: { createKernel }, timeout, immediate } = loadWithSpies();
    const startedAt = Date.now();
    const kernel = createKernel();
    kernel.spawn('sleeper', async () => {
      await kernel.sleep(60_000);
      await kernel.sleep(60_000);
    });
    await kernel.settle();
    await kernel.advanceBy(30_000);

    expect(kernel.now()).toBe(150_000);
    expect(timeout).toHaveBeenCalled();
    expect(timeout.mock.calls.every(([, ms]) => ms === 0)).toBe(true);
    expect(immediate).not.toHaveBeenCalled();
    expect(Date.now()).toBe(startedAt);
  });

  it('driveVirtualClock yields with setTimeout(0) and no fake time passes', async () => {
    const { clock: { VirtualClock, driveVirtualClock }, timeout, immediate } = loadWithSpies();
    const startedAt = Date.now();
    const clock = new VirtualClock();
    const value = await driveVirtualClock(clock, async () => {
      await Promise.all([clock.sleep(200), clock.sleep(200)]);
      await clock.sleep(100);
      return clock.now();
    });

    expect(value).toBe(300);
    expect(timeout).toHaveBeenCalled();
    expect(timeout.mock.calls.every(([, ms]) => ms === 0)).toBe(true);
    expect(immediate).not.toHaveBeenCalled();
    expect(Date.now()).toBe(startedAt);
  });

  it('detects a deadlock without moving fake time', async () => {
    const { kernel: { createKernel, DeadlockError } } = loadWithSpies();
    const startedAt = Date.now();
    const kernel = createKernel();
    kernel.spawn('stuck', () => new Promise<void>(() => {}));
    await expect(kernel.settle()).rejects.toBeInstanceOf(DeadlockError);
    expect(Date.now()).toBe(startedAt);
  });

  /**
   * opslab 的 velero 命令 `void cluster.advanceBy(5_000)`，同时 Go CLI 在等一个 20ms 的定时器。
   * 以前 Node 走 setImmediate、浏览器走 setTimeout，两边在 20ms 里推进的虚拟时间完全不同。
   * 现在只有一条路，而且在假时间下每次结果都一样。
   */
  it('interleaves a pending advanceBy with an outside timer the same way every time', async () => {
    const { kernel: { createKernel } } = loadWithSpies();
    const observe = async () => {
      const kernel = createKernel();
      const ticks: number[] = [];
      kernel.setInterval(() => ticks.push(kernel.now()), 1_000, { background: true });
      const advancing = kernel.advanceBy(5_000);
      let seenAt = -1;
      setTimeout(() => { seenAt = kernel.now(); }, 20);
      await jest.advanceTimersByTimeAsync(20);
      await advancing;
      return { seenAt, ticks };
    };

    const first = await observe();
    expect(first).toEqual({ seenAt: 5_000, ticks: [1_000, 2_000, 3_000, 4_000, 5_000] });
    expect(await observe()).toEqual(first);
  });
});
