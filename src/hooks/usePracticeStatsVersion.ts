/**
 * 练习统计的版本号：attempt 事件写入后自增，卡片据此重读 localStorage。
 *
 * storage 事件只在其它文档里触发，所以写入方（savePracticeAttemptEvents）
 * 还会派发 PRACTICE_STATS_UPDATED_EVENT；两个都听才同时覆盖
 * 「本窗口写入」和「另一个窗口写入」。
 */
import { useEffect, useState } from 'react';
import { PRACTICE_STATS_UPDATED_EVENT } from '../lib/practiceStats';

const STORAGE_KEY = 'practice-attempt-events-v1';

export function usePracticeStatsVersion(): number {
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const bump = () => setVersion((value) => value + 1);
    const onStorage = (event: StorageEvent) => {
      // key 为 null 表示另一个窗口调用了 localStorage.clear()
      if (event.key === STORAGE_KEY || event.key === null) bump();
    };
    window.addEventListener(PRACTICE_STATS_UPDATED_EVENT, bump);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(PRACTICE_STATS_UPDATED_EVENT, bump);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  return version;
}
