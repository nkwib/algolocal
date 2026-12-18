/**
 * presets.test.ts 与 presets-<k>.test.ts 共用：读预置题目，定义「参考实现能通关、骨架过不了」那一遍。
 * 这一遍按「项目 × 语言」分给几个分片文件（见 tests/stageParts.js），每份都在 3 秒的 fast 预算之内。
 * 调用方要包在 describe('preset projects') 里，测试名和拆开之前一样。
 */
import * as ts from 'typescript';
import fs from 'fs';
import path from 'path';

import { runStage } from '../../src/lib/engineering/runner';
import { createTranspiler } from '../../src/lib/engineering/transpile';
import { analyzeWorkspace } from '../../src/lib/engineering/analysis';
import { computeScoreCard } from '../../src/lib/engineering/scoring';
import { projectView } from '../../src/lib/engineering/workspace';
import { stagePart } from '../stageParts';
import type { EngineeringProject, WorkspaceFile } from '../../src/lib/engineering/types';

const transpile = createTranspiler(ts);

function toMap(files: WorkspaceFile[]): Record<string, string> {
  return files.reduce<Record<string, string>>((acc, file) => {
    acc[file.path] = file.content;
    return acc;
  }, {});
}

const projectsPath = path.join(process.cwd(), 'projects', 'projects.json');
export const projects: EngineeringProject[] = JSON.parse(fs.readFileSync(projectsPath, 'utf8'));

/**
 * ops 形态的项目没有 JavaScript 版本。
 *
 * 「换一种语言重做一遍」对代码题成立，对「敲命令改 YAML」这类题不成立 ——
 * 那里根本没有一份用户写的 TypeScript 可以派生。
 */
export const codeProjects = projects.filter((project) => (project.workspace?.kind ?? 'code') === 'code');

function workspaceFor(project: EngineeringProject, stageIndex: number, solved: boolean) {
  const files: Record<string, string> = { ...toMap(project.files) };
  for (let index = 0; index <= stageIndex; index += 1) {
    Object.assign(files, toMap(project.stages[index].starterFiles || []));
  }
  const lastReference = solved ? stageIndex : stageIndex - 1;
  for (let index = 0; index <= lastReference; index += 1) {
    Object.assign(files, toMap(project.stages[index].referenceFiles || []));
  }
  return files;
}

// 内容只写一份 TS，JS 版是构建时派生的。派生出来的东西必须自己能跑通，
// 否则学员切到 JS 就会撞上一堆不是自己写出来的失败。
const languagesOf = (project: EngineeringProject) => ['typescript', ...Object.keys(project.variants || {})];
const sweepUnit = (project: EngineeringProject, language: string) => `${project.id} (${language})`;
const SWEEP_UNITS = codeProjects.flatMap((project) => languagesOf(project).map((language) => sweepUnit(project, language)));

export function describeStageSweep(testFile: string): void {
  const { owns } = stagePart(testFile, SWEEP_UNITS);

  /**
   * ops 形态的反向验证不在这里。
   *
   * 那些关卡的隐藏用例 import 的是 `@ops/lab`，要先起一个真集群、跑一遍参考命令
   * 才谈得上「参考解能过」；而且要 142MB 的 CLI 产物。放在 tests/opslab/stages
   * 里做，那边本来就按产物在不在决定跑不跑。
   */
  codeProjects.forEach((rawProject) => {
    languagesOf(rawProject).filter((language) => owns(sweepUnit(rawProject, language))).forEach((language) => {
    const project = language === 'typescript' ? rawProject : projectView(rawProject, language as any);

    describe(sweepUnit(rawProject, language), () => {
      project.stages.forEach((stage, stageIndex) => {
        it(`stage ${stageIndex + 1} (${stage.id}) is solvable by its reference implementation`, async () => {
          const report = await runStage({
            files: workspaceFor(project, stageIndex, true),
            specs: stage.specs,
            lab: stage.lab,
            gates: stage.gates,
            transpile,
          });

          const failures = report.cases.filter((testCase) => !testCase.passed);
          expect(failures.map((testCase) => `${testCase.name}: ${testCase.error}`)).toEqual([]);
          expect(report.gates.filter((gate) => !gate.passed)).toEqual([]);
          expect(report.status).toBe('passed');

          const scoreCard = computeScoreCard({
            report,
            quality: analyzeWorkspace(workspaceFor(project, stageIndex, true)),
            weights: project.weights,
          });
          expect(scoreCard.total).toBeGreaterThan(60);
        });

        it(`stage ${stageIndex + 1} (${stage.id}) rejects the starter skeleton`, async () => {
          const files = workspaceFor(project, stageIndex, false);
          const report = await runStage({
            files,
            specs: stage.specs,
            lab: stage.lab,
            gates: stage.gates,
            transpile,
          });

          expect(report.status).not.toBe('passed');

          /**
           * 而且骨架不该有分。
           *
           * 之前一份原样未动的骨架能拿 75：正确性 0，但并发/延迟/容错/封装/优雅全是 100
           * ——「什么都没发生」被当成了「什么都做对了」，参考实现也才 89~100，
           * 整个刻度挤在 75 到 100 之间。
           */
          const scoreCard = computeScoreCard({
            report,
            quality: analyzeWorkspace(files),
            weights: project.weights,
            // 这就是「一行没改过」的状态
            workspaceTouched: false,
          });

          // 静态分析这时评的是平台发下来的骨架，不该算成你的封装与优雅
          expect(
            scoreCard.dimensions
              .filter((d) => d.key === 'encapsulation' || d.key === 'elegance')
              .every((d) => d.measured)
          ).toBe(false);

          if (stageIndex === 0) {
            // 第 1 关的骨架是完全空的：一分都不该有
            expect(scoreCard.total).toBe(0);
          } else {
            // 后面几关的「骨架」带着前几关的参考实现，会顺带过掉几条用例，
            // 拿到的分应该和通过率相称，离通关线（60）很远
            expect(scoreCard.total).toBeLessThan(30);
          }
        });
      });
    });
    });
  });
}
