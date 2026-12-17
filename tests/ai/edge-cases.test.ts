/**
 * /api/edge-cases：题目由服务端加载，模型只提议输入，回复经过过滤后才进 result。
 */
import fs from 'fs';
import path from 'path';
import handler from '../../pages/api/edge-cases';

const twoSumSolution: string = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), 'public', 'problems.json'), 'utf8')
).find((problem: { id: string }) => problem.id === 'two-sum').solution.js;

const CONFIG = { openAI: { apiKey: 'k', model: 'gpt-4.1' }, selectedProvider: 'openai' };

function createFakeRes(): Record<string, any> {
  const res: any = {
    written: [] as string[],
    headersSent: false,
    ended: false,
    writeHead(status: number, headers: Record<string, string>) {
      res.statusCode = status;
      res.headers = headers;
      res.headersSent = true;
    },
    write(chunk: string) {
      res.written.push(chunk);
    },
    end() {
      res.ended = true;
    },
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(body: unknown) {
      res.jsonBody = body;
      return res;
    },
    on() {},
  };
  return res;
}

function fakeStreamResponse(chunks: string[]): any {
  let index = 0;
  return {
    ok: true,
    headers: { get: () => 'text/event-stream' },
    body: {
      getReader: () => ({
        read: async () => {
          if (index >= chunks.length) return { done: true, value: undefined };
          const value = new TextEncoder().encode(chunks[index]);
          index += 1;
          return { done: false, value };
        },
      }),
    },
  };
}

/** 把模型回复切成两段 OpenAI 风格的 SSE 分块 */
function modelReply(text: string): any {
  const half = Math.floor(text.length / 2);
  return fakeStreamResponse([
    `data: ${JSON.stringify({ choices: [{ delta: { content: text.slice(0, half) } }] })}\n\n`,
    `data: ${JSON.stringify({ choices: [{ delta: { content: text.slice(half) } }] })}\n\n`,
    'data: [DONE]\n\n',
  ]);
}

function collectEvents(res: any): any[] {
  return res.written
    .map((frame: string) => {
      const match = frame.match(/^data: (.*)\n\n$/);
      if (!match) return null;
      try {
        return JSON.parse(match[1]);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

async function call(body: unknown, method = 'POST') {
  const res = createFakeRes();
  await handler({ method, body } as any, res as any);
  return res;
}

describe('/api/edge-cases', () => {
  const originalFetch = global.fetch;
  let errorSpy: jest.SpyInstance;
  beforeEach(() => {
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    global.fetch = originalFetch;
    errorSpy.mockRestore();
  });

  it('streams the raw reply and returns only valid, new inputs without outputs', async () => {
    const reply = JSON.stringify({
      cases: [
        { input: '[-3,4,3,90],0', why: 'negatives', output: '[0,2]' },
        { input: '[ 5 , 5 ],10', why: 'dup of existing', output: '[0,1]' },
        { input: '[1,2', why: 'malformed' },
        { input: '[1,1],2', why: 'equal pair', output: '[77,88]' },
      ],
    });
    const fetchMock = jest.fn().mockResolvedValue(modelReply('```json\n' + reply + '\n```'));
    global.fetch = fetchMock as any;

    const res = await call({ problemId: 'two-sum', locale: 'en', existingInputs: ['[5,5],10'], config: CONFIG });

    const events = collectEvents(res);
    const result = events.find((event) => event.type === 'result')?.result;
    expect(result).toEqual({
      cases: [
        { input: '[-3,4,3,90],0', why: 'negatives' },
        { input: '[1,1],2', why: 'equal pair' },
      ],
      dropped: 2,
    });
    expect(JSON.stringify(result)).not.toMatch(/\[0,2\]|\[77,88\]|output/);
    expect(events.some((event) => event.type === 'delta')).toBe(true);
    expect(events.pop()).toEqual({ type: 'done' });
    expect(res.ended).toBe(true);

    // 服务端自己加载题目：提示词里有题面，没有参考解法
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
    const promptText = sent.messages.map((message: any) => message.content).join('\n');
    expect(promptText).toContain('function twoSum(nums, target)');
    expect(promptText).toContain('[5,5],10');
    expect(promptText).not.toContain(twoSumSolution);
  });

  it('ignores any client-sent problem and uses the library copy', async () => {
    global.fetch = jest.fn().mockResolvedValue(modelReply('{"cases":[{"input":"[1,1],2"}]}')) as any;
    const res = await call({
      problemId: 'two-sum',
      problem: { id: 'two-sum', tests: [{ input: '"x"', output: '1' }] },
      config: CONFIG,
    });
    const result = collectEvents(res).find((event) => event.type === 'result')?.result;
    expect(result.cases).toEqual([{ input: '[1,1],2', why: '' }]);
  });

  it('returns 404 for an unknown problem without calling the model', async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock as any;
    const res = await call({ problemId: 'no-such-problem', config: CONFIG });
    expect(res.statusCode).toBe(404);
    expect(res.jsonBody).toEqual({ error: expect.stringContaining('no-such-problem') });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses drill problems with 400', async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock as any;
    const res = await call({ problemId: 'drill-sp-probe-route', config: CONFIG });
    expect(res.statusCode).toBe(400);
    expect(res.jsonBody.error).toMatch(/drill/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [{}],
    [{ problemId: 42 }],
    [{ problemId: 'two-sum', locale: 'fr' }],
    [{ problemId: 'two-sum', existingInputs: 'x' }],
    [{ problemId: 'two-sum', existingInputs: [1] }],
    [{ problemId: 'two-sum', language: 3 }],
  ])('rejects a bad body %j with 400', async (body) => {
    const res = await call(body);
    expect(res.statusCode).toBe(400);
  });

  it('rejects non-POST methods', async () => {
    const res = await call({}, 'GET');
    expect(res.statusCode).toBe(405);
  });

  it('turns a reply with no usable cases into an SSE error event', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      modelReply(JSON.stringify({ cases: [{ input: '[1,2' }, { input: '[2,7,11,15],9' }, { input: '"s",1' }] }))
    ) as any;

    const res = await call({ problemId: 'two-sum', config: CONFIG });
    const events = collectEvents(res);
    const error = events.find((event) => event.type === 'error');
    expect(error.message).toMatch(/No usable edge cases.*3 rejected/);
    expect(typeof error.details).toBe('string');
    expect(events.find((event) => event.type === 'result')).toBeUndefined();
    expect(events.pop()).toEqual({ type: 'done' });
  });

  it('turns an unparseable reply into an SSE error event', async () => {
    global.fetch = jest.fn().mockResolvedValue(modelReply('sorry, I cannot')) as any;
    const res = await call({ problemId: 'two-sum', config: CONFIG });
    const error = collectEvents(res).find((event) => event.type === 'error');
    expect(error.message).toMatch(/parse/i);
  });
});
