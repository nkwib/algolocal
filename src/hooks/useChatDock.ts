import { useSyncExternalStore } from 'react';
import type { AppShellAsideConfiguration } from '@mantine/core';
import {
  CHAT_DOCK_KEY,
  DEFAULT_DOCK_PREFS,
  asideConfig,
  clampDockWidth,
  loadDockPrefs,
  parseDockPrefs,
  saveDockPrefs,
  type ChatDockMode,
  type ChatDockPrefs,
} from '../lib/chatDock';

export type { ChatDockMode, ChatDockPrefs } from '../lib/chatDock';

interface DockState {
  prefs: ChatDockPrefs;
  /** 只在内存里：每次加载页面都从收起开始，打开才算用了 AI */
  open: boolean;
  dragging: boolean;
}

export interface ChatDock extends ChatDockPrefs {
  open: boolean;
  dragging: boolean;
  setOpen(open: boolean): void;
  setMode(mode: ChatDockMode): void;
  setWidth(px: number): void;
  setDragging(dragging: boolean): void;
  aside: AppShellAsideConfiguration | undefined;
}

// 页面（给 AppShell 配 aside）和对话组件（渲染 aside）各自调用 hook，
// 用模块级 store 保证两边看到同一份状态
const SERVER_STATE: DockState = { prefs: DEFAULT_DOCK_PREFS, open: false, dragging: false };
let state: DockState = SERVER_STATE;
let loaded = false;
const listeners = new Set<() => void>();

function emit(next: DockState) {
  state = next;
  listeners.forEach((listener) => listener());
}

function getSnapshot(): DockState {
  if (!loaded && typeof window !== 'undefined') {
    loaded = true;
    state = { ...state, prefs: loadDockPrefs() };
  }
  return state;
}

function onStorage(event: StorageEvent) {
  if (event.key !== CHAT_DOCK_KEY) return;
  emit({ ...getSnapshot(), prefs: parseDockPrefs(event.newValue, window.innerWidth) });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener('storage', onStorage);
  };
}

function updatePrefs(patch: Partial<ChatDockPrefs>) {
  const current = getSnapshot();
  const prefs = { ...current.prefs, ...patch };
  saveDockPrefs(prefs);
  emit({ ...current, prefs });
}

const actions = {
  setOpen(open: boolean) {
    const current = getSnapshot();
    if (current.open !== open) emit({ ...current, open });
  },
  setMode(mode: ChatDockMode) {
    if (getSnapshot().prefs.mode !== mode) updatePrefs({ mode });
  },
  setWidth(px: number) {
    const width = clampDockWidth(px, typeof window === 'undefined' ? undefined : window.innerWidth);
    if (getSnapshot().prefs.width !== width) updatePrefs({ width });
  },
  setDragging(dragging: boolean) {
    const current = getSnapshot();
    if (current.dragging !== dragging) emit({ ...current, dragging });
  },
};

export function useChatDock(): ChatDock {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, () => SERVER_STATE);
  return {
    ...snapshot.prefs,
    open: snapshot.open,
    dragging: snapshot.dragging,
    ...actions,
    aside: asideConfig(snapshot.prefs, snapshot.open),
  };
}
