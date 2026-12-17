/**
 * 提交源码的确定性 hash。
 *
 * 用 FNV-1a 而不是内容差量对比：同一次跑的多次重放会产生一致结果，
 * 而任何编辑（哪怕改动一个字符）都会得到不同的 hash，从而成为一次新的独立尝试。
 * 注意：这只是「这次提交的代码」的身份标识，不作为证据权重使用。
 */
export function hashCode(source: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < source.length; i += 1) {
    hash ^= source.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}
