/**
 * 预置题目的回归测试：题目文案的基本约束，以及 TypeScript 版每一关参考实现能通关、
 * 骨架过不了。派生出来的 JavaScript 版那一遍在 presets-javascript.test.ts，
 * 两个文件能在两个 worker 上并行跑。
 */
import { availableLanguages } from '../../src/lib/engineering/workspace';
import { codeProjects, describeStageSweep, projects } from './presets.shared';

describe('preset projects', () => {
  it('ships at least one project', () => {
    expect(projects.length).toBeGreaterThan(0);
  });

  it('offers JavaScript alongside TypeScript', () => {
    for (const project of codeProjects) {
      expect(availableLanguages(project)).toEqual(['typescript', 'javascript']);
    }
  });

  it('explains prerequisite concepts before every stage', () => {
    const problems: string[] = [];

    for (const project of projects) {
      for (const stage of project.stages) {
        const where = `${project.id}/${stage.id}`;
        if (!stage.primer?.zh) problems.push(`${where} needs a Chinese primer`);
        if (!stage.primer?.en) problems.push(`${where} needs an English primer`);
        if ((stage.primer?.zh.length || 0) < 150) problems.push(`${where} Chinese primer is too brief`);
        if ((stage.primer?.en.length || 0) < 500) problems.push(`${where} English primer is too brief`);
        if ((stage.primer?.zh.split(/\n\n+/).length || 0) < 2) {
          problems.push(`${where} Chinese primer needs explanatory paragraphs`);
        }
        if ((stage.primer?.en.split(/\n\n+/).length || 0) < 2) {
          problems.push(`${where} English primer needs explanatory paragraphs`);
        }
        if (`${stage.primer?.zh}\n${stage.primer?.en}`.match(/[—–]/)) {
          problems.push(`${where} uses mechanical long dashes`);
        }
      }
    }

    expect(problems).toEqual([]);
  });

  it('derived JavaScript files carry no TypeScript syntax', () => {
    for (const project of codeProjects) {
      const variant = project.variants?.javascript;
      expect(variant).toBeDefined();

      const everyFile = [
        ...(variant!.files || []),
        ...variant!.stages.flatMap((stage) => [
          ...(stage.starterFiles || []),
          ...(stage.referenceFiles || []),
          ...(stage.specs || []),
        ]),
      ];

      for (const file of everyFile) {
        expect(file.path.endsWith('.ts')).toBe(false);

        // 注释里保留类型契约是有意的，这里只看代码部分
        const code = file.content
          .split('\n')
          .filter((line) => !line.trim().startsWith('//'))
          .join('\n');

        expect(code).not.toMatch(/^\s*(export\s+)?interface\s/m);
        expect(code).not.toMatch(/:\s*(string|number|boolean|Promise<)/);
      }
    }
  });

  /**
   * 题目文案是批量脚本改过的，而 mermaid 的边标签写法（A -- label --> B）
   * 很容易被「把 -- 换成标点」这类顺手替换改坏，改坏了只有打开页面才看得见。
   * 这里把围栏代码块的基本语法钉住。
   */
  describe('markdown code blocks', () => {
    const fenced: Array<{ where: string; lang: string; body: string }> = [];

    const collect = (node: unknown, where: string) => {
      if (Array.isArray(node)) {
        node.forEach((item, index) => collect(item, `${where}[${index}]`));
      } else if (node && typeof node === 'object') {
        Object.entries(node as Record<string, unknown>).forEach(([key, value]) =>
          collect(value, `${where}.${key}`)
        );
      } else if (typeof node === 'string' && node.includes('```')) {
        const pattern = /```(\w*)\n([\s\S]*?)```/g;
        let match: RegExpExecArray | null;
        while ((match = pattern.exec(node))) {
          fenced.push({ where, lang: match[1], body: match[2] });
        }
      }
    };

    collect(projects, 'projects');

    it('every fence is closed', () => {
      expect(fenced.length).toBeGreaterThan(0);
    });

    it('mermaid edge labels keep their `--` syntax', () => {
      const mermaid = fenced.filter((block) => block.lang === 'mermaid');
      expect(mermaid.length).toBeGreaterThan(0);

      const broken: string[] = [];
      for (const block of mermaid) {
        for (const line of block.body.split('\n')) {
          // "C, yes --> H" 是 "C -- yes --> H" 被改坏后的样子。
          // 判断前先把带引号的节点标签抹掉：标签里出现逗号完全正常
          // （`WP["writePage(id, data)"] --> MARK[...]`），
          // 不抹的话这条规则会把正常的图整片误报。
          const outsideLabels = line.replace(/"[^"]*"/g, '"L"');
          if (/[A-Za-z0-9\]}],\s+\S+\s+-{2,}>/.test(outsideLabels)) {
            broken.push(`${block.where}: ${line.trim()}`);
          }
        }
      }
      expect(broken).toEqual([]);
    });

    it('mermaid blocks declare a diagram type', () => {
      for (const block of fenced.filter((item) => item.lang === 'mermaid')) {
        const first = block.body.trim().split('\n')[0].trim();
        expect(first).toMatch(/^(flowchart|graph|sequenceDiagram|stateDiagram|classDiagram)/);
      }
    });
  });

  describeStageSweep((language) => language === 'typescript');

});
