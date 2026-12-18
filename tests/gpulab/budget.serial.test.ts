/**
 * VM 吞吐的预算。量的是墙钟，所以这个文件单独成一档（见 jest.config.js），
 * 等并行的几轮跑完再独占机器跑。
 *
 * 并行时 worker 会被排到能效核上，同一个 GEMM 实测只剩 0.67M 到 1.05M warp 指令/秒，
 * 单独跑是 1.5M。而热路径上每条指令多分配一个小对象，单独跑也是 0.67M 左右：
 * 并行下这两种情况分不开，放宽门槛等于不测。
 */
import { GpuDevice, compileSource, dim3 } from '../../src/lib/gpulab';

jest.setTimeout(120_000);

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

    const startedAt = Date.now();
    gpu.launch(kernel, { grid: dim3(n / 16, n / 16), block: dim3(16, 16) }, [dA, dB, dC, n]);
    const elapsed = Date.now() - startedAt;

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

    // 这是**回归哨兵，不是性能指标**。
    //
    // jest 自己就吃掉 5–7 倍（SWC 转译 + 模块注册表 + vm 上下文）：同一段代码
    // 纯 node 下是 13.5M warp 指令/秒，这里只有约 2M。关卡规模按前一个数设计。
    // 这条断言的作用是「有人往热路径里加了会分配内存的东西」时能立刻发现。
    const metrics = gpu.metrics();
    const warpInstsPerSecond = metrics.inst.warpExecuted / Math.max(1, elapsed) * 1000;
    expect(warpInstsPerSecond).toBeGreaterThan(700_000);
  });
});
