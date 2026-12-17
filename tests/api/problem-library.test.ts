import fs from 'fs';
import os from 'os';
import path from 'path';
import { readLibrary, writeLibrary } from '../../src/lib/server/problemLibrary';

function tempRoot(withSrc: boolean): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'problem-lib-'));
  const content = JSON.stringify([{ id: 'a' }], null, 2) + '\n';
  fs.mkdirSync(path.join(root, 'public'));
  fs.writeFileSync(path.join(root, 'public', 'problems.json'), content);
  if (withSrc) {
    fs.mkdirSync(path.join(root, 'problems'));
    fs.writeFileSync(path.join(root, 'problems', 'problems.json'), content);
  }
  return root;
}

describe('problemLibrary', () => {
  it('round-trips and writes identical bytes to both copies', () => {
    const root = tempRoot(true);
    const problems = readLibrary<{ id: string; x?: number }>(root);
    expect(problems).toEqual([{ id: 'a' }]);
    problems.push({ id: 'b', x: 1 });
    writeLibrary(root, problems);

    const pub = fs.readFileSync(path.join(root, 'public', 'problems.json'), 'utf8');
    const src = fs.readFileSync(path.join(root, 'problems', 'problems.json'), 'utf8');
    expect(pub).toBe(JSON.stringify(problems, null, 2) + '\n');
    expect(src).toBe(pub);
    expect(readLibrary(root)).toEqual(problems);
    expect(fs.readdirSync(path.join(root, 'public'))).toEqual(['problems.json']);
    expect(fs.readdirSync(path.join(root, 'problems'))).toEqual(['problems.json']);
  });

  it('writes only the public copy when the problems/ dir is absent', () => {
    const root = tempRoot(false);
    writeLibrary(root, [{ id: 'z' }]);
    expect(readLibrary(root)).toEqual([{ id: 'z' }]);
    expect(fs.existsSync(path.join(root, 'problems'))).toBe(false);
  });

  it('leaves the existing file intact and no temp file behind when a write fails', () => {
    const root = tempRoot(true);
    const before = fs.readFileSync(path.join(root, 'public', 'problems.json'), 'utf8');
    const circular: any = { id: 'c' };
    circular.self = circular;
    expect(() => writeLibrary(root, [circular])).toThrow();
    const spy = jest.spyOn(fs, 'renameSync').mockImplementationOnce(() => {
      throw new Error('rename failed');
    });
    expect(() => writeLibrary(root, [{ id: 'd' }])).toThrow('rename failed');
    spy.mockRestore();
    expect(fs.readFileSync(path.join(root, 'public', 'problems.json'), 'utf8')).toBe(before);
    expect(fs.readFileSync(path.join(root, 'problems', 'problems.json'), 'utf8')).toBe(before);
    expect(fs.readdirSync(path.join(root, 'public'))).toEqual(['problems.json']);
    expect(fs.readdirSync(path.join(root, 'problems'))).toEqual(['problems.json']);
  });
});
