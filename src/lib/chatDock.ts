/**
 * AI 对话的停靠偏好：浮动窗口还是右侧边栏，以及边栏宽度。
 * 纯函数 + localStorage 读写，不依赖 React，方便在 node 里测。
 */
import type { AppShellAsideConfiguration } from '@mantine/core';

export type ChatDockMode = 'floating' | 'sidebar';

export interface ChatDockPrefs {
  mode: ChatDockMode;
  width: number;
}

export const CHAT_DOCK_KEY = 'ai-chat-dock-v1';
export const DOCK_MIN_WIDTH = 320;
export const DOCK_MAX_WIDTH = 720;
export const DOCK_DEFAULT_WIDTH = 400;
export const DEFAULT_DOCK_PREFS: ChatDockPrefs = { mode: 'floating', width: DOCK_DEFAULT_WIDTH };

/** 上限取 720 和半屏里较小的那个，编辑器至少留一半 */
export function clampDockWidth(px: number, viewportWidth?: number): number {
  if (!Number.isFinite(px)) return DOCK_DEFAULT_WIDTH;
  const max = viewportWidth
    ? Math.max(DOCK_MIN_WIDTH, Math.min(DOCK_MAX_WIDTH, viewportWidth / 2))
    : DOCK_MAX_WIDTH;
  return Math.round(Math.min(Math.max(px, DOCK_MIN_WIDTH), max));
}

export function parseDockPrefs(raw: string | null, viewportWidth?: number): ChatDockPrefs {
  if (!raw) return DEFAULT_DOCK_PREFS;
  try {
    const data = JSON.parse(raw);
    return {
      mode: data?.mode === 'sidebar' ? 'sidebar' : 'floating',
      width: typeof data?.width === 'number' ? clampDockWidth(data.width, viewportWidth) : DOCK_DEFAULT_WIDTH,
    };
  } catch {
    return DEFAULT_DOCK_PREFS;
  }
}

/** 浮动模式不给 aside 配置；移动端始终收起，由浮动弹窗兜底 */
export function asideConfig(prefs: ChatDockPrefs, open: boolean): AppShellAsideConfiguration | undefined {
  if (prefs.mode !== 'sidebar') return undefined;
  return { width: prefs.width, breakpoint: 'md', collapsed: { desktop: !open, mobile: true } };
}

export function loadDockPrefs(): ChatDockPrefs {
  if (typeof window === 'undefined') return DEFAULT_DOCK_PREFS;
  try {
    return parseDockPrefs(window.localStorage.getItem(CHAT_DOCK_KEY), window.innerWidth);
  } catch {
    return DEFAULT_DOCK_PREFS;
  }
}

export function saveDockPrefs(prefs: ChatDockPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CHAT_DOCK_KEY, JSON.stringify(prefs));
  } catch {
    // 配额满了就只在内存里生效
  }
}
