/**
 * 服务端的参考解法沙箱：worker_threads 里跑，超时就掐掉线程，下一次换新线程。
 */
import { createReferenceSandbox } from '../../src/lib/server/referenceSandbox';

const add = 'module.exports = function add(a, b) { return a + b; };';
const reverse = `module.exports = function reverse(head) {
  let prev = null;
  while (head) { const next = head.next; head.next = prev; prev = head; head = next; }
  return prev;
};`;

describe('createReferenceSandbox', () => {
  it('runs the reference and returns its result', async () => {
    const sandbox = createReferenceSandbox();
    try {
      await expect(sandbox.execute(add, '2, 3', { strict: true, isLinkedList: false })).resolves.toEqual({ result: 5, error: null });
      await expect(sandbox.execute(reverse, '[1,2,3]', { strict: true, isLinkedList: true })).resolves.toEqual({ result: [3, 2, 1], error: null });
      await expect(sandbox.execute(add, '[1,', { strict: true, isLinkedList: false })).resolves.toMatchObject({ error: expect.stringMatching(/^Invalid input/) });
      await expect(
        sandbox.execute('module.exports = () => { throw new Error("nope"); };', '1', { strict: true, isLinkedList: false })
      ).resolves.toEqual({ result: null, error: 'nope' });
    } finally {
      sandbox.dispose();
    }
  });

  it('times out a hanging reference and keeps working afterwards', async () => {
    const sandbox = createReferenceSandbox(300);
    try {
      const hang = await sandbox.execute('module.exports = () => { while (true) {} };', '1', { strict: true, isLinkedList: false });
      expect(hang.error).toMatch(/timed out/);
      await expect(sandbox.execute(add, '1, 1', { strict: true, isLinkedList: false })).resolves.toEqual({ result: 2, error: null });
    } finally {
      sandbox.dispose();
    }
  });
});
