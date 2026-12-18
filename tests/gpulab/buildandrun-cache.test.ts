/**
 * `lab.buildAndRun()` 复用上一次的结果，前提是世界没变。
 */
import { buildWorld, createGpuLabApi, GpuLabError, type GpuWorldSpec } from '../../src/lib/gpulab/lab';

const N = 256;

const SCALE = (factor: number) => `
__global__ void scale(const float* in, float* out, int n) {
  int i = blockIdx.x * blockDim.x + threadIdx.x;
  if (i < n) out[i] = in[i] * ${factor}.0f;
}
`;

const CRASH = `
__global__ void scale(const float* in, float* out, int n) {
  int i = blockIdx.x * blockDim.x + threadIdx.x;
  out[i + 100000000] = in[i];
}
`;

function spec(source: string): GpuWorldSpec {
  return {
    seed: 7,
    globalBytes: 1024 * 1024,
    machine: { files: { '/root/kernel.cu': source } },
    bench: {
      sources: ['kernel.cu'],
      buffers: [
        { name: 'in', length: N, fill: { kind: 'iota' } },
        { name: 'out', length: N, fill: { kind: 'zeros' } },
      ],
      launches: [{ kernel: 'scale', grid: [N / 64], block: [64], args: ['in', 'out', N] }],
    },
  };
}

function setup(source = SCALE(2)) {
  const world = buildWorld(spec(source));
  const lab = createGpuLabApi(world);
  const run = jest.spyOn(world, 'run');
  const nvccCalls = () => run.mock.calls.filter(([command]) => command.startsWith('nvcc')).length;
  return { world, lab, nvccCalls };
}

describe('buildAndRun cache', () => {
  it('hits on repeated calls and leaves the same world behind', async () => {
    const { world, lab, nvccCalls } = setup();
    await expect(lab.buildAndRun()).resolves.toBeUndefined();
    const lastRun = world.lastRun;
    const metrics = lab.metrics();
    const out = lab.buffer('out');

    await expect(lab.buildAndRun()).resolves.toBeUndefined();
    await lab.buildAndRun();

    expect(nvccCalls()).toBe(1);
    expect(world.lastRun).toBe(lastRun);
    expect(lab.metrics()).toEqual(metrics);
    expect(lab.buffer('out')).toEqual(out);
    expect(out[3]).toBe(6);
  });

  it('matches an uncached world run for run', async () => {
    const cached = setup();
    await cached.lab.buildAndRun();
    await cached.lab.buildAndRun();

    const fresh = setup();
    await fresh.lab.buildAndRun();

    expect(cached.lab.metrics()).toEqual(fresh.lab.metrics());
    expect(cached.lab.staticMetrics()).toEqual(fresh.lab.staticMetrics());
    expect(cached.lab.peakBytes()).toBe(fresh.lab.peakBytes());
    expect(cached.lab.buffer('out')).toEqual(fresh.lab.buffer('out'));
  });

  it('shares one run between concurrent callers', async () => {
    const { lab, nvccCalls } = setup();
    await Promise.all([lab.buildAndRun(), lab.buildAndRun(), lab.buildAndRun()]);
    expect(nvccCalls()).toBe(1);
  });

  it('misses after a source edit that bypasses the shell', async () => {
    const { world, lab, nvccCalls } = setup();
    await lab.buildAndRun();
    expect(lab.buffer('out')[3]).toBe(6);

    world.machine.vfs.writeFile('/root/kernel.cu', SCALE(3));
    await lab.buildAndRun();

    expect(nvccCalls()).toBe(2);
    expect(lab.buffer('out')[3]).toBe(9);
  });

  it('misses after a source is removed', async () => {
    const { world, lab } = setup();
    await lab.buildAndRun();
    world.machine.vfs.remove('/root/kernel.cu');
    await expect(lab.buildAndRun()).rejects.toThrow(/Cannot open input file/);
  });

  it.each([
    ['sh', (lab: ReturnType<typeof setup>['lab']) => lab.sh('true')],
    ['build', (lab: ReturnType<typeof setup>['lab']) => lab.build()],
    ['run', (lab: ReturnType<typeof setup>['lab']) => lab.run()],
    ['racecheck', (lab: ReturnType<typeof setup>['lab']) => lab.racecheck()],
  ])('misses after lab.%s()', async (_name, act) => {
    const { world, lab, nvccCalls } = setup();
    await lab.buildAndRun();
    await act(lab);
    const before = nvccCalls();
    const lastRun = world.lastRun;

    await lab.buildAndRun();

    expect(nvccCalls()).toBe(before + 1);
    expect(world.lastRun).not.toBe(lastRun);
  });

  it('misses after a command typed straight into the world', async () => {
    const { world, lab, nvccCalls } = setup();
    await lab.buildAndRun();
    await world.run('./bench');
    await lab.buildAndRun();
    expect(nvccCalls()).toBe(2);
  });

  it('misses after the device is touched directly', async () => {
    const { world, lab, nvccCalls } = setup();
    await lab.buildAndRun();
    world.gpu.reset();
    await lab.buildAndRun();
    expect(nvccCalls()).toBe(2);
    expect(lab.buffer('out')[3]).toBe(6);
  });

  it('misses after the working directory changes', async () => {
    const { world, lab, nvccCalls } = setup();
    world.machine.vfs.writeFile('/tmp/kernel.cu', SCALE(5));
    await lab.buildAndRun();
    world.machine.shell.cwd = '/tmp';
    await lab.buildAndRun();
    expect(nvccCalls()).toBe(2);
  });

  it('caches a failed run but hands each caller its own error', async () => {
    const { lab, nvccCalls } = setup(CRASH);
    const first = await lab.buildAndRun().catch((error: unknown) => error);
    const second = await lab.buildAndRun().catch((error: unknown) => error);

    expect(first).toBeInstanceOf(GpuLabError);
    expect(second).toBeInstanceOf(GpuLabError);
    expect(second).not.toBe(first);
    expect((second as Error).message).toBe((first as Error).message);
    expect((first as Error).message).toMatch(/^跑挂了/);
    expect(nvccCalls()).toBe(1);
  });

  it('does not cache an unexpected throw', async () => {
    const world = buildWorld({ ...spec(SCALE(2)), bench: undefined });
    const lab = createGpuLabApi(world);
    const first = await lab.buildAndRun().catch((error: unknown) => error);
    const second = await lab.buildAndRun().catch((error: unknown) => error);
    expect(first).toBeInstanceOf(GpuLabError);
    expect(second).not.toBe(first);
  });
});
