#!/usr/bin/env node
/**
 * Rewrite tests/stageWeights.json from a jest JSON report, so stage parts stay balanced.
 *
 *   npm run test:full -- --json --outputFile=/tmp/full.json
 *   node scripts/stage-weights.js /tmp/full.json
 *
 * The unit is the stage id taken from the test title (第 N 关 <id>), summed over its tests.
 * See tests/stageParts.js.
 */
const fs = require('fs');
const path = require('path');

// 不属于某一关、但大到要单独分片的用例：describe 标题 -> 单位名（和 stages.shared.ts 里一致）
const EXTRA_UNITS = { '同一个会话里跑第二次': 'second-run' };
const STAGE = /第 \d+ 关[ ：]([a-z0-9-]+)/;

const report = process.argv[2];
if (!report) {
  console.error('usage: node scripts/stage-weights.js <jest --json output>');
  process.exit(1);
}

const weights = {};
for (const file of JSON.parse(fs.readFileSync(report, 'utf8')).testResults) {
  if (!/\/stages-\d+\.\w+\.test\.ts$/.test(file.name)) continue;
  const group = path.basename(path.dirname(file.name));
  for (const test of file.assertionResults) {
    const titles = [...test.ancestorTitles, test.title];
    const unit = STAGE.exec(titles.join(' > '))?.[1] ?? titles.map((t) => EXTRA_UNITS[t]).find(Boolean);
    if (!unit) continue;
    weights[group] ??= {};
    weights[group][unit] = (weights[group][unit] ?? 0) + (test.duration ?? 0) / 1000;
  }
}

const out = {};
for (const group of Object.keys(weights).sort()) {
  out[group] = {};
  for (const unit of Object.keys(weights[group]).sort()) {
    out[group][unit] = Math.max(0.1, Math.round(weights[group][unit] * 10) / 10);
  }
}
const target = path.join(__dirname, '..', 'tests', 'stageWeights.json');
fs.writeFileSync(target, JSON.stringify(out, null, 2) + '\n');
console.log(`wrote ${target}: ${Object.entries(out).map(([g, u]) => `${g} ${Object.keys(u).length}`).join(', ')}`);
