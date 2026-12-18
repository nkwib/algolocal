/**
 * nanotorch 生成物的新鲜度：只读文件、跑一次 build-nanotorch.js --check，不起 Pyodide，所以在 fast 里。
 * 真正在 Python 里跑 nanotorch 的用例在 nanotorch.pyodide.test.ts。
 */
import { readdirSync } from 'fs';
import { join } from 'path';
import { execFileSync } from 'child_process';
import { NANOTORCH_HASH, NANOTORCH_SOURCES } from '../../src/lib/llmlab/python/sources.generated';

const ROOT = join(__dirname, '..', '..');

describe('生成物的新鲜度', () => {
  /*
   * 「改了 .py 忘了重新生成」的表现是：代码看着是新的、跑的是旧的，
   * 而且不报任何错。和算子核那个 .wasm 是同一类问题，同一类防线。
   */
  it('sources.generated.ts 和 nanotorch/*.py 一致', () => {
    expect(() =>
      execFileSync('node', ['scripts/build-nanotorch.js', '--check'], { cwd: ROOT })
    ).not.toThrow();
  });

  it('指纹是全部源文件算出来的', () => {
    expect(NANOTORCH_HASH).toHaveLength(16);
    // 数量对不上说明新加的 .py 没进生成物 —— 那种情况下 import 会在浏览器里才炸
    const names = readdirSync(join(ROOT, 'src', 'lib', 'llmlab', 'python', 'nanotorch'))
      .filter((n) => n.endsWith('.py'));
    const embedded = Object.keys(NANOTORCH_SOURCES).map((k) => k.replace(/^nanotorch\//, ''));
    expect(embedded.sort()).toEqual(names.sort());
  });
});
