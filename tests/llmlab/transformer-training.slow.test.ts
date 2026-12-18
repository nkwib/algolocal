/**
 * 端到端训练：transformer.test.ts 的第 3 类用例，「它真的学得会」。
 * 800 步训练要跑好几秒，放在 slow 里，npm run test:full 才跑。
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { createRuntime, type Runtime } from '../../src/lib/llmlab/bridge';
import { Transformer, type ModelConfig } from '../../src/lib/llmlab/model/transformer';
import { inductionBatch } from './induction';

const WASM = join(__dirname, '..', '..', 'public', 'llmlab', 'llmlab-kernels.wasm');
const bytes = readFileSync(WASM);

function fresh(): Runtime {
  return createRuntime(bytes);
}

describe('它真的学得会', () => {
  /*
   * 归纳任务：序列前半随机、后半照抄。后半段每个位置都能靠「往回看半个序列」
   * 精确预测，而 bigram / unigram 原理上做不到 —— 前半段是均匀随机的。
   *
   * 所以 loss 掉到均匀熵以下这件事，**只可能来自注意力真的在工作**。
   * 这正是第 16 关「打穿 bigram 基线」那条门槛的形状。
   */
  const vocab = 16;
  const seqLen = 16;
  const batch = 16;
  const cfg: ModelConfig = {
    vocabSize: vocab, dModel: 64, nLayer: 2, nHead: 4, nKvHead: 2,
    hidden: 128, blockSize: seqLen, seed: 11,
  };

  it('800 步之后基本把这个任务解掉了 —— 逼近信息论地板', () => {
    const rt = fresh();
    const model = new Transformer(rt, cfg);
    model.allocActivations(batch);

    const uniform = Math.log(vocab);              // 2.7726
    /*
     * 信息论地板。16 个预测位置里：
     *   t = 0..6  预测的是均匀随机的符号 —— 谁也预测不了，每个 ln(V)
     *   t = 7..15 预测的是半个序列之前出现过的那个 —— 注意力够得着就是 0
     * 所以 loss ≥ 7·ln(V)/16 ≈ 1.213。
     *
     * （第一版这里写的是 /(seqLen−1)，把预测位置数错成 15，
     * 于是地板算成 1.294，比模型实际达到的 1.229 还高 —— 一个「跑出来
     * 比理论极限还好」的结果本该立刻引起怀疑，而它确实引起了。）
     */
    const floor = (7 * uniform) / seqLen;

    const steps = 800;
    const warm = 20;
    const history: number[] = [];
    for (let step = 1; step <= steps; step++) {
      const { idx, tgt } = inductionBatch(batch, seqLen, vocab, 1000 + step);
      model.setBatch(idx, tgt);
      model.zeroGrad();
      const loss = model.forward();
      model.backward();
      const lr = 3e-3 * (step <= warm
        ? step / warm
        : 0.1 + 0.9 * 0.5 * (1 + Math.cos((Math.PI * (step - warm)) / (steps - warm))));
      model.step({ lr, step });
      history.push(loss);
    }

    const first = history.slice(0, 5).reduce((a, b) => a + b, 0) / 5;
    const last = history.slice(-10).reduce((a, b) => a + b, 0) / 10;
    console.log(
      `  均匀熵 ${uniform.toFixed(3)} / 理论地板 ${floor.toFixed(3)} / ` +
      `起步 ${first.toFixed(3)} → 末尾 ${last.toFixed(3)}`
    );

    expect(first).toBeGreaterThan(uniform * 0.9);   // 起步就该在均匀熵附近
    /*
     * 门槛按「规矩二」定：卡在朴素值（均匀熵 2.773）与参考值（实测 1.229）之间、
     * 靠近参考侧，两个数都写在这儿。1.5 对实测值留了 22% 的余量，
     * 换个初始化、换台机器都翻不掉。
     */
    expect(last).toBeLessThan(1.5);
    /*
     * 而且要**逼近地板**才算真学会了 —— 只降到 1.9 那种是学了个大概，
     * 归纳头还没真正形成。实测 1.229 / 地板 1.213，差 1.3%。
     */
    expect(last).toBeLessThan(floor * 1.15);
    // 反过来也不能低于地板：低于它说明任务构造错了（后半段泄漏进了前半段）
    expect(last).toBeGreaterThan(floor * 0.95);
    expect(Number.isFinite(last)).toBe(true);
  }, 180_000);
});
