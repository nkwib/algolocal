/**
 * 读当前 drill 的进度，并在它变化时自动刷新。
 *
 * 刷新信号有两个来源：saveDrillProgress 派发的自定义事件，
 * 以及跨标签页的 storage 事件。progress 每次都从 localStorage
 * 重新加载，因此刷新 / 重开页面后状态原样恢复。
 */
import { useEffect, useMemo, useState } from 'react';
import { getDrillDefinition } from '../lib/drills/definitions';
import {
  DRILL_PROGRESS_UPDATED_EVENT,
  DRILL_STORAGE_KEY,
  loadDrillProgress,
} from '../lib/drills/store';

export function useDrillProgress(drillId: string | null | undefined) {
  const definition = useMemo(
    () => (drillId ? getDrillDefinition(drillId) : null),
    [drillId]
  );
  const stepIds = useMemo(
    () => (definition ? definition.steps.map((step) => step.id) : []),
    [definition]
  );
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!drillId) return;
    const bump = () => setVersion((v) => v + 1);
    const onStorage = (event: StorageEvent) => {
      if (event.key === DRILL_STORAGE_KEY) bump();
    };
    window.addEventListener(DRILL_PROGRESS_UPDATED_EVENT, bump);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(DRILL_PROGRESS_UPDATED_EVENT, bump);
      window.removeEventListener('storage', onStorage);
    };
  }, [drillId]);

  const progress = useMemo(
    () => (drillId && stepIds.length > 0 ? loadDrillProgress(drillId, stepIds) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [drillId, stepIds.length, version]
  );

  return { progress, definition };
}
