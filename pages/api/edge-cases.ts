/**
 * 测试面板的「生成边界用例」。
 *
 * 题目由服务端按 id 从题库读取，不信任客户端发来的题目；
 * 模型只看到题面、模板和示例输入，看不到参考解法和用户代码。
 */
import type { NextApiRequest, NextApiResponse } from 'next';
import { promises as fs } from 'fs';
import * as path from 'path';
import {
  abortSignalFor,
  AIProviderConfig,
  extractJson,
  streamStructured,
  StructuredStreamError,
  statusForError,
} from '../../src/lib/server/aiProvider';
import {
  buildEdgeCaseMessages,
  EdgeCaseProblem,
  EdgeCaseResult,
  filterEdgeCases,
} from '../../src/lib/customTests/edgeCases';

interface EdgeCaseBody {
  problemId?: unknown;
  locale?: unknown;
  language?: unknown;
  existingInputs?: unknown;
  config?: AIProviderConfig;
}

type LibraryProblem = EdgeCaseProblem & { drill?: unknown };

async function loadProblem(id: string): Promise<LibraryProblem | undefined> {
  const appRoot = process.env.APP_ROOT || process.cwd();
  const raw = await fs.readFile(path.join(appRoot, 'public', 'problems.json'), 'utf8');
  const problems = JSON.parse(raw) as LibraryProblem[];
  return problems.find((problem) => problem.id === id);
}

function badBody(body: EdgeCaseBody): string | null {
  if (typeof body.problemId !== 'string' || body.problemId === '') return 'problemId is required';
  if (body.locale !== undefined && body.locale !== 'en' && body.locale !== 'zh') return 'locale must be en or zh';
  if (body.language !== undefined && typeof body.language !== 'string') return 'language must be a string';
  if (
    body.existingInputs !== undefined &&
    (!Array.isArray(body.existingInputs) || body.existingInputs.some((input) => typeof input !== 'string'))
  ) {
    return 'existingInputs must be an array of strings';
  }
  return null;
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const body = (req.body || {}) as EdgeCaseBody;
    const invalid = badBody(body);
    if (invalid) return res.status(400).json({ error: invalid });

    const problemId = body.problemId as string;
    const locale = (body.locale as 'en' | 'zh' | undefined) ?? 'en';
    const language = body.language as string | undefined;
    const existingInputs = (body.existingInputs as string[] | undefined) ?? [];

    const problem = await loadProblem(problemId);
    if (!problem) return res.status(404).json({ error: `Problem not found: ${problemId}` });
    // 练习题有自己的判题和求助锁，不提供 AI 用例
    if (problem.drill) return res.status(400).json({ error: 'Edge cases are not available for drill problems' });

    const messages = buildEdgeCaseMessages(problem, { locale, language, existingInputs });

    await streamStructured<EdgeCaseResult>(res, messages, body.config, {
      temperature: 0.7,
      maxTokens: 2000,
      signal: abortSignalFor(res),
      onComplete: (generatedContent) => {
        let parsed: unknown;
        try {
          parsed = extractJson(generatedContent);
        } catch {
          throw new StructuredStreamError('Failed to parse generated edge cases', generatedContent);
        }

        const result = filterEdgeCases(problem, parsed, existingInputs);
        if (result.cases.length === 0) {
          throw new StructuredStreamError(
            `No usable edge cases in the model reply (${result.dropped} rejected as invalid or duplicate)`,
            generatedContent
          );
        }
        return result;
      },
    });
  } catch (error) {
    console.error('Error generating edge cases:', error);
    const message = (error as Error).message || 'Unknown error';
    if (res.headersSent) {
      res.write(`data: ${JSON.stringify({ type: 'error', message })}\n\n`);
      res.write(`data: ${JSON.stringify({ type: 'done' })}\n\n`);
      res.end();
      return;
    }
    return res.status(statusForError(error)).json({ error: message });
  }
}
