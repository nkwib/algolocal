/**
 * 题库的两份副本：public/problems.json（运行时读的）和 problems/problems.json（源码里的）。
 * 以 public 那份为准读；写的时候两份写成同样的字节。打包后的应用没有 problems/ 目录，就只写 public。
 */
import fs from 'fs';
import path from 'path';

/** 相对 rootDir 的路径 */
export interface LibraryFiles {
  pub: string;
  src: string;
}

export const LIBRARY_FILES: LibraryFiles = {
  pub: path.join('public', 'problems.json'),
  src: path.join('problems', 'problems.json'),
};

export function readLibrary<T = { id: string }>(rootDir: string, files: LibraryFiles = LIBRARY_FILES): T[] {
  return JSON.parse(fs.readFileSync(path.join(rootDir, files.pub), 'utf8'));
}

export function writeLibrary(rootDir: string, problems: unknown[], files: LibraryFiles = LIBRARY_FILES): void {
  const content = JSON.stringify(problems, null, 2) + '\n';
  const targets = [path.join(rootDir, files.pub)];
  const src = path.join(rootDir, files.src);
  if (fs.existsSync(path.dirname(src))) targets.push(src);

  // 先把所有临时文件写完再逐个 rename：写到一半失败时两份原文件都还在，不会留下截断的 JSON
  const temps: string[] = [];
  try {
    for (const target of targets) {
      const temp = `${target}.${process.pid}.${Date.now().toString(36)}.tmp`;
      temps.push(temp);
      fs.writeFileSync(temp, content, 'utf8');
    }
    targets.forEach((target, i) => fs.renameSync(temps[i], target));
  } catch (error) {
    for (const temp of temps) fs.rmSync(temp, { force: true });
    throw error;
  }
}
