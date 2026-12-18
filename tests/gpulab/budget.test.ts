/**
 * VM 热路径的预算。
 *
 * 以前量的是墙钟吞吐（warp 指令/秒），并行时 worker 被排到能效核上，
 * 「热路径上每条指令多分配一个小对象」和「机器忙」分不开。现在数的是
 * 这一次 launch 期间的 minor GC：不分配就不触发，和机器快慢无关。
 * 实测现状 0 次；每条 warp 指令多分配一个小对象就是 7 到 9 次。
 */
import { PerformanceObserver, constants } from 'perf_hooks';
import { GpuDevice, compileSource, dim3 } from '../../src/lib/gpulab';

/** 数 run() 期间发生了几次 minor GC（新生代回收） */
async function countMinorGcs(run: () => void): Promise<number> {
  const entries: PerformanceEntry[] = [];
  const observer = new PerformanceObserver((list) => { entries.push(...list.getEntries()); });
  observer.observe({ entryTypes: ['gc'] });
  try {
    run();
    // GC 条目是 Node 在 GC 之后异步送来的，先让它们送到
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    entries.push(...observer.takeRecords());
  } finally {
    observer.disconnect();
  }
  return entries.filter((entry) => (entry as PerformanceEntry & { detail?: { kind?: number } }).detail?.kind === constants.NODE_PERFORMANCE_GC_MINOR).length;
}

jest.setTimeout(120_000);

// 模拟器是确定性的：同一个 kernel 同一组参数，warp 指令数分毫不差
const WARP_INSTS = 1_341_440;

function device(): GpuDevice {
  return new GpuDevice({ globalBytes: 4 * 1024 * 1024 });
}

async function compileOne(source: string, name: string) {
  const kernels = await compileSource(source);
  const kernel = kernels.get(name);
  if (!kernel) throw new Error(`没编出 ${name}，只有 ${[...kernels.keys()].join(', ')}`);
  return kernel;
}

describe('执行预算', () => {
  it('朴素 GEMM 在 N=128 时跑得动，指令量在设计预算内', async () => {
    const kernel = await compileOne(`
      __global__ void sgemm(const float* A, const float* B, float* C, int n) {
        int row = blockIdx.y * blockDim.y + threadIdx.y;
        int col = blockIdx.x * blockDim.x + threadIdx.x;
        if (row < n && col < n) {
          float acc = 0.0f;
          for (int k = 0; k < n; ++k) acc = fmaf(A[row * n + k], B[k * n + col], acc);
          C[row * n + col] = acc;
        }
      }
    `, 'sgemm');

    const n = 128;
    const gpu = device();
    const dA = gpu.malloc(n * n * 4);
    const dB = gpu.malloc(n * n * 4);
    const dC = gpu.malloc(n * n * 4);
    const A = Float32Array.from({ length: n * n }, (_, i) => ((i % 7) - 3) * 0.25);
    const B = Float32Array.from({ length: n * n }, (_, i) => ((i % 5) - 2) * 0.5);
    gpu.copyIn(dA, A);
    gpu.copyIn(dB, B);

    const minorGcs = await countMinorGcs(() => {
      gpu.launch(kernel, { grid: dim3(n / 16, n / 16), block: dim3(16, 16) }, [dA, dB, dC, n]);
    });

    // 结果对着 float64 的参考实现比，用相对误差界
    const C = gpu.copyOut(dC, n * n);
    for (let row = 0; row < n; row += 8) {
      for (let col = 0; col < n; col += 8) {
        let expected = 0;
        for (let k = 0; k < n; k += 1) expected += A[row * n + k] * B[k * n + col];
        const scale = Math.max(1, Math.abs(expected));
        expect(Math.abs(C[row * n + col] - expected) / scale).toBeLessThan(2e-5);
      }
    }

    // 这是**回归哨兵，不是性能指标**：有人往热路径里加了会分配内存的东西时能立刻发现。
    // 留一次余量给 launch 开始时新生代恰好快满的情况
    expect(minorGcs).toBeLessThanOrEqual(1);
    expect(gpu.metrics().inst.warpExecuted).toBe(WARP_INSTS);
  });
});
