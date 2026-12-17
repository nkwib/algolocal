/**
 * attempt 事件存储的回归测试：统计卡片靠 PRACTICE_STATS_UPDATED_EVENT 刷新，
 * 清空和写入都必须通知到同一窗口里的监听者。
 */
import {
  PRACTICE_STATS_UPDATED_EVENT,
  appendPracticeAttemptEvent,
  clearPracticeAttemptEvents,
  loadPracticeAttemptEvents,
} from '../../src/lib/practiceStats';

class MemoryStorage {
  private store = new Map<string, string>();
  getItem(key: string) {
    return this.store.has(key) ? this.store.get(key)! : null;
  }
  setItem(key: string, value: string) {
    this.store.set(key, value);
  }
  removeItem(key: string) {
    this.store.delete(key);
  }
}

describe('practice attempt events', () => {
  let dispatched: string[];

  beforeEach(() => {
    dispatched = [];
    (globalThis as any).window = {
      localStorage: new MemoryStorage(),
      dispatchEvent: (event: Event) => {
        dispatched.push(event.type);
        return true;
      },
    };
  });

  afterEach(() => {
    delete (globalThis as any).window;
  });

  const base = {
    problemId: 'two-sum',
    language: 'javascript',
    totalTests: 3,
    passedTests: 3,
    allPassed: true,
  };

  test('清空时通知监听者', () => {
    appendPracticeAttemptEvent(base);
    dispatched = [];
    clearPracticeAttemptEvents();
    expect(loadPracticeAttemptEvents()).toEqual([]);
    expect(dispatched).toEqual([PRACTICE_STATS_UPDATED_EVENT]);
  });

  test('solutionViewed 原样写入事件', () => {
    appendPracticeAttemptEvent({ ...base, traceOpened: false, aiUsed: false, solutionViewed: true });
    const [event] = loadPracticeAttemptEvents();
    expect(event).toMatchObject({ traceOpened: false, aiUsed: false, solutionViewed: true });
  });
});
