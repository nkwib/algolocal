/**
 * Tests run on fake timers only (tests/harness/virtualTime.js). This guard fails when a
 * test reaches for real time: switching timers back, re-installing them (which would
 * strand modules that captured the first clock), or reading a clock jest does not fake.
 */
import fs from 'fs';
import path from 'path';

const TESTS = path.join(__dirname, '..');
const SELF = path.relative(TESTS, __filename);

const FORBIDDEN: Array<[RegExp, string]> = [
  [/\buseRealTimers\s*\(/, 'tests never switch back to real timers'],
  [/\buseFakeTimers\s*\(/, 'fake timers are already on; use jest.setSystemTime or advance the clock'],
  [/\bgetRealSystemTime\s*\(/, 'tests never read the real clock'],
  [/\bperformance\.now\s*\(|\bprocess\.hrtime\b/, 'tests never measure wall-clock time'],
  [/\bdoNotFake\b/, 'which timers are fake is decided once, in jest.config.js'],
];

function testSources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'fixtures' ? [] : testSources(full);
    return /\.(ts|js)$/.test(entry.name) ? [full] : [];
  });
}

describe('fake time guard', () => {
  it('no test reaches for real time', () => {
    const offences: string[] = [];
    for (const file of testSources(TESTS)) {
      const rel = path.relative(TESTS, file);
      if (rel === SELF) continue;
      fs.readFileSync(file, 'utf8').split('\n').forEach((line, index) => {
        for (const [pattern, why] of FORBIDDEN) {
          if (pattern.test(line)) offences.push(`tests/${rel}:${index + 1}: ${why}`);
        }
      });
    }
    expect(offences).toEqual([]);
  });
});
