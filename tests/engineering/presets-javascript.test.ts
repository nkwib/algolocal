/**
 * 派生出来的 JavaScript 版预置题目：每一关参考实现能通关、骨架过不了。
 * 和 presets.test.ts 是同一遍检查，拆开只是为了并行。
 */
import { describeStageSweep } from './presets.shared';

describe('preset projects', () => {
  describeStageSweep((language) => language !== 'typescript');
});
