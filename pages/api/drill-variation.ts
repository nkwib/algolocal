/**
 * 自适应练习的 AI 变体生成（PR3）。
 *
 * 与手动生成器 /api/generate-problem 不同，这里到手的不是成品：
 * 模型只产出「题目数据」（标题 / 描述 / 用例），示例由验证器从用例生成，
 * runner、参考解法与期望值都由验证器合成或重算（src/lib/drills/oracle.ts）。
 * 任何验证失败都不会写题库，用户拿到的只有错误列表。
 * 请求体只包含目标技能的客观摘要，绝不发送历史记录或代码。
 */
import type { NextApiRequest, NextApiResponse } from 'next';
import * as path from 'path';
import {
  abortSignalFor,
  AIProviderConfig,
  ChatMessage,
  extractJson,
  NoProviderError,
  streamStructured,
  StructuredStreamError,
  statusForError,
} from '../../src/lib/server/aiProvider';
import { validateAndSave, VariationDraft } from '../../src/lib/drills/oracle';

const SYSTEM_PROMPT = `You generate practice problem data for a shortest-path drill. You return ONLY valid JSON, no text around it.

The problem family is fixed:
- Function signature: shortestDistance(n, edges, start, end)
- edges is a list of [u, v, w] triples; the graph is undirected; weights are nonnegative integers
- Size limits: 2 <= n <= 1000, at most 5000 edges, weights at most 1000000
- Return the smallest total weight from start to end, or -1 when no route exists
- Test input format: "n, [[u,v,w],...], start, end" as a JSON-parsable list
- Test output format: a JSON number (the shortest distance)

You must produce exercises that can expose this mistake: a learner stops at the first route their search finds, never comparing costs.
- label "reachable": cases the route-finder must pass (no route at all, single obvious route, or a cheap detour that happens to match the shortest distance)
- label "shortest": cases where the first route a depth-first search finds is longer than the shortest one, so the route-finder fails them

Exactly this JSON shape:

{
  "id": "optional-kebab-case-identifier",
  "title": { "en": "English title", "zh": "中文标题" },
  "difficulty": "Easy|Medium|Hard",
  "description": { "en": "English problem statement", "zh": "中文题面" },
  "tests": [ { "input": "4, [[0,1,5],[1,3,5],[0,2,1],[2,3,1]], 0, 3", "output": "2", "label": "shortest" } ]
}

Hard requirements:
1. At least 3 tests; at least one "reachable" and at least one "shortest".
2. Every expected output must be the true shortest distance of that input.
3. Never include code, templates, solutions or explanations: the runner and the reference solution are synthesized by the validator.
4. Escape all special characters in JSON strings properly (newlines as \\n, quotes as \\").
5. Verify your JSON parses before ending the response.`;

interface Objective {
  en: string;
  zh: string;
}

function userPrompt(objective: Objective): string {
  return `Create one fresh, unseen variation for this skill objective:

Objective: ${objective.en}
目标：${objective.zh}

The learner will press "run" on your tests through the app's own runner. Follow the JSON contract exactly.`;
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const {
      objective,
      config,
    } = req.body as { objective?: Objective; config?: AIProviderConfig };

    if (
      !objective ||
      typeof objective.en !== 'string' ||
      typeof objective.zh !== 'string'
    ) {
      return res.status(400).json({ error: 'A skill objective with en and zh summaries is required' });
    }

    const messages: ChatMessage[] = [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: userPrompt(objective) },
    ];

    await streamStructured(res, messages, config, {
      temperature: 0.7,
      maxTokens: 4000,
      signal: abortSignalFor(res),
      onComplete: async (generatedContent) => {
        let draft: VariationDraft;
        try {
          draft = extractJson<VariationDraft>(generatedContent);
        } catch (parseError) {
          throw new StructuredStreamError('Failed to parse generated variation data', generatedContent);
        }

        // 验证 + 落库是一次全有或全无的调用：
        // 验证不通过时不会碰题库文件。
        const appRoot = process.env.APP_ROOT || process.cwd();
        const outcome = await validateAndSave(draft, appRoot);

        if (!outcome.ok) {
          throw new StructuredStreamError(
            `Variation rejected: ${outcome.errors.join('; ')}`,
            generatedContent
          );
        }

        return {
          success: true,
          problem: outcome.problem,
          message: `Validated and saved variation: ${outcome.problem.title.en}`,
        };
      },
    });
  } catch (error) {
    console.error('Error generating drill variation:', error);
    const message =
      error instanceof NoProviderError ? error.message : (error as Error).message || 'Unknown error';
    if (res.headersSent) {
      res.write(`data: ${JSON.stringify({ type: 'error', message })}\n\n`);
      res.write(`data: ${JSON.stringify({ type: 'done' })}\n\n`);
      res.end();
      return;
    }
    return res.status(statusForError(error)).json({ error: message });
  }
}
