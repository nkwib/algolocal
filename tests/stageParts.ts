/**
 * 关卡反向验证的分片。
 *
 * 一个项目几十关，串行跑要一两分钟，所以拆成 stages-1.<档>.test.ts 到 stages-N.<档>.test.ts，
 * 让 jest 的多个 worker 并行跑：第 i 关（从 0 数）归第 i % N + 1 份。
 * N 就是同目录下这组文件的个数，加一个文件就多分一份。编号必须从 1 连到 N，
 * 缺一份的话那一份里的关卡就悄悄不跑了，所以宁可让整个文件挂掉。
 */
import fs from 'node:fs';
import path from 'node:path';

export interface StagePart {
  /** 从 1 数 */
  part: number;
  /** 第 index 关（从 0 数）是否归这一份 */
  owns(index: number): boolean;
}

export function stagePart(testFile: string): StagePart {
  const name = path.basename(testFile);
  const own = /^(.+)-(\d+)(\.\w+\.test\.ts)$/.exec(name);
  if (!own) throw new Error(`${name} 不是分片文件，应形如 stages-1.slow.test.ts`);
  const [, prefix, , suffix] = own;
  const numbers = fs.readdirSync(path.dirname(testFile))
    .filter((file) => file.startsWith(`${prefix}-`) && file.endsWith(suffix))
    .map((file) => Number(file.slice(prefix.length + 1, -suffix.length)))
    .sort((a, b) => a - b);
  if (numbers.some((n, i) => n !== i + 1)) {
    throw new Error(`${prefix}-N${suffix} 的编号必须从 1 连到 N，现在是 ${numbers.join(', ')}`);
  }
  const part = Number(own[2]);
  return { part, owns: (index) => index % numbers.length === part - 1 };
}
