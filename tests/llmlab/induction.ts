// transformer.test.ts 与 transformer-training.slow.test.ts 共用的合成任务

/** 归纳任务：`x[0..h-1]` 随机，`x[h..2h-1]` 照抄前半段 */
export function inductionBatch(
  batch: number, seqLen: number, vocab: number, seed: number
): { idx: Int32Array; tgt: Int32Array } {
  let s = seed >>> 0 || 1;
  const next = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; };
  const half = seqLen / 2;
  const idx = new Int32Array(batch * seqLen);
  const tgt = new Int32Array(batch * seqLen);
  for (let b = 0; b < batch; b++) {
    const row = new Int32Array(seqLen + 1);
    for (let i = 0; i < half; i++) row[i] = next() % vocab;
    for (let i = half; i < seqLen + 1; i++) row[i] = row[i - half];
    for (let t = 0; t < seqLen; t++) {
      idx[b * seqLen + t] = row[t];
      tgt[b * seqLen + t] = row[t + 1];
    }
  }
  return { idx, tgt };
}
