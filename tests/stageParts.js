/**
 * 关卡反向验证的分片。
 *
 * 一个项目几十关，串行跑要一两分钟，所以拆成 stages-1.<档>.test.ts 到 stages-N.<档>.test.ts，
 * 让 jest 的多个 worker 并行跑。N 就是同目录下这组文件的个数。编号必须从 1 连到 N，
 * 缺一份的话那一份里的关卡就悄悄不跑了，所以宁可让整个文件挂掉。
 *
 * 关卡（以及少数不分关卡的大用例）是分片的单位；engineering 的 presets-<k>.test.ts 用同一套，
 * 单位是「项目 × 语言」，表里没有它们，按等重分。每个单位的耗时记在 tests/stageWeights.json，
 * 按「最长的先放，放进当前最轻的那一份」分配，让每一份跑得差不多久。表里没有的单位
 * （新加的关卡）按这一组的中位数算。表是 scripts/stage-weights.js 从一次 --json 跑出来的。
 * test-sequencer.js 也用同一张表估每一份的耗时，冷缓存时先起最慢的那几份。
 */
const fs = require('node:fs');
const path = require('node:path');

const WEIGHTS = require('./stageWeights.json');

const PART_FILE = /^(.+)-(\d+)((?:\.\w+)?\.test\.ts)$/;

function median(values) {
  if (values.length === 0) return 1;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function partCount(testFile) {
  const name = path.basename(testFile);
  const own = PART_FILE.exec(name);
  if (!own) throw new Error(`${name} 不是分片文件，应形如 stages-1.slow.test.ts`);
  const [, prefix, , suffix] = own;
  const numbers = fs.readdirSync(path.dirname(testFile))
    .filter((file) => file.startsWith(`${prefix}-`) && file.endsWith(suffix))
    .map((file) => Number(file.slice(prefix.length + 1, -suffix.length)))
    .sort((a, b) => a - b);
  if (numbers.some((n, i) => n !== i + 1)) {
    throw new Error(`${prefix}-N${suffix} 的编号必须从 1 连到 N，现在是 ${numbers.join(', ')}`);
  }
  return { part: Number(own[2]), parts: numbers.length };
}

/** 每个单位归哪一份（从 1 数），以及每一份的估计秒数 */
function assign(group, units, parts) {
  const table = WEIGHTS[group] ?? {};
  const fallback = median(Object.values(table));
  const weight = (unit) => table[unit] ?? fallback;
  const order = [...units].sort((a, b) => weight(b) - weight(a) || (a < b ? -1 : 1));
  const loads = new Array(parts).fill(0);
  const owner = new Map();
  for (const unit of order) {
    const lightest = loads.indexOf(Math.min(...loads));
    owner.set(unit, lightest + 1);
    loads[lightest] += weight(unit);
  }
  return { owner, loads };
}

/**
 * @param {string} testFile 分片文件自己的 __filename
 * @param {string[]} units 这一组全部的单位（一般是关卡 id），每份传的必须一样
 * @returns {{ part: number, owns(unit: string): boolean }}
 */
function stagePart(testFile, units) {
  const { part, parts } = partCount(testFile);
  const { owner } = assign(path.basename(path.dirname(testFile)), units, parts);
  return { part, owns: (unit) => owner.get(unit) === part };
}

/** 给测试排序用：按表估这一份要跑多少秒；不是分片文件就返回 null */
function estimatePart(testFile) {
  if (!PART_FILE.test(path.basename(testFile))) return null;
  const group = path.basename(path.dirname(testFile));
  if (!WEIGHTS[group]) return null;
  const { part, parts } = partCount(testFile);
  return assign(group, Object.keys(WEIGHTS[group]), parts).loads[part - 1];
}

module.exports = { stagePart, estimatePart };
