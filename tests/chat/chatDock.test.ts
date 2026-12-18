/**
 * AI 对话停靠偏好：模式、宽度、AppShell aside 配置和 localStorage 往返。
 */
import {
  CHAT_DOCK_KEY,
  DEFAULT_DOCK_PREFS,
  DOCK_MAX_WIDTH,
  DOCK_MIN_WIDTH,
  asideConfig,
  clampDockWidth,
  loadDockPrefs,
  parseDockPrefs,
  saveDockPrefs,
} from '../../src/lib/chatDock';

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

describe('parseDockPrefs', () => {
  it('defaults to the floating window', () => {
    expect(parseDockPrefs(null)).toEqual({ mode: 'floating', width: 400 });
    expect(DEFAULT_DOCK_PREFS.mode).toBe('floating');
  });

  it('falls back to the default on corrupt JSON', () => {
    expect(parseDockPrefs('{not json')).toEqual(DEFAULT_DOCK_PREFS);
  });

  it('keeps a valid sidebar preference', () => {
    expect(parseDockPrefs(JSON.stringify({ mode: 'sidebar', width: 500 }))).toEqual({ mode: 'sidebar', width: 500 });
  });

  it('ignores unknown modes and non-numeric widths', () => {
    expect(parseDockPrefs(JSON.stringify({ mode: 'bottom', width: 'wide' }))).toEqual(DEFAULT_DOCK_PREFS);
  });

  it('clamps a stored width to the current viewport', () => {
    expect(parseDockPrefs(JSON.stringify({ mode: 'sidebar', width: 700 }), 1000).width).toBe(500);
  });
});

describe('clampDockWidth', () => {
  it('stays within 320..720', () => {
    expect(clampDockWidth(100)).toBe(DOCK_MIN_WIDTH);
    expect(clampDockWidth(5000)).toBe(DOCK_MAX_WIDTH);
    expect(clampDockWidth(456.6)).toBe(457);
  });

  it('caps at half the viewport', () => {
    expect(clampDockWidth(700, 1200)).toBe(600);
    expect(clampDockWidth(900, 2000)).toBe(DOCK_MAX_WIDTH);
  });

  it('never caps below the minimum on a narrow viewport', () => {
    expect(clampDockWidth(500, 500)).toBe(DOCK_MIN_WIDTH);
  });

  it('replaces non-finite widths with the default', () => {
    expect(clampDockWidth(NaN)).toBe(400);
  });
});

describe('asideConfig', () => {
  it('gives no aside in floating mode, open or not', () => {
    expect(asideConfig({ mode: 'floating', width: 400 }, false)).toBeUndefined();
    expect(asideConfig({ mode: 'floating', width: 400 }, true)).toBeUndefined();
  });

  it('collapses the sidebar on desktop when closed', () => {
    expect(asideConfig({ mode: 'sidebar', width: 450 }, false)).toEqual({
      width: 450,
      breakpoint: 'md',
      collapsed: { desktop: true, mobile: true },
    });
  });

  it('shows the sidebar on desktop when open, never on mobile', () => {
    expect(asideConfig({ mode: 'sidebar', width: 450 }, true)).toEqual({
      width: 450,
      breakpoint: 'md',
      collapsed: { desktop: false, mobile: true },
    });
  });
});

describe('dock prefs persistence', () => {
  beforeEach(() => {
    (global as any).window = { localStorage: new MemoryStorage(), innerWidth: 1600 };
  });

  afterEach(() => {
    delete (global as any).window;
  });

  it('round-trips through localStorage', () => {
    saveDockPrefs({ mode: 'sidebar', width: 520 });
    expect(JSON.parse((global as any).window.localStorage.getItem(CHAT_DOCK_KEY))).toEqual({
      mode: 'sidebar',
      width: 520,
    });
    expect(loadDockPrefs()).toEqual({ mode: 'sidebar', width: 520 });
  });

  it('loads the default when nothing was saved', () => {
    expect(loadDockPrefs()).toEqual(DEFAULT_DOCK_PREFS);
  });

  it('swallows quota errors', () => {
    (global as any).window.localStorage.setItem = () => {
      throw new Error('QuotaExceededError');
    };
    expect(() => saveDockPrefs({ mode: 'sidebar', width: 400 })).not.toThrow();
  });

  it('returns the default without a window', () => {
    delete (global as any).window;
    expect(loadDockPrefs()).toEqual(DEFAULT_DOCK_PREFS);
  });
});
