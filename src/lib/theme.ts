/**
 * 主题：日间宣纸白 / 夜间暖灰。
 *
 * 三种取值（跟随系统 / 日间 / 夜间）来自 `appSettings.theme`，落到
 * `document.documentElement.dataset.theme`，CSS 用 `[data-theme='dark']` 覆盖变量。
 *
 * 为什么不只靠 `prefers-color-scheme`：手机上很多人系统是深色但看资料想要浅底，
 * 反过来也有。给一个显式开关比猜用户意图靠谱。
 */
import { Capacitor } from '@capacitor/core';
import { StatusBar, Style } from '@capacitor/status-bar';

export type ThemeMode = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';
export type SurfaceMode = 'paper' | 'glass';

const DARK_QUERY = '(prefers-color-scheme: dark)';
const SURFACE_KEY = 'lawmate.surface';
export const SURFACE_CHANGE_EVENT = 'lawmate:surface-change';

/** 读取界面质感偏好：桌面宽屏默认启用「液态玻璃」，移动端默认「宣纸」。 */
export function getSurfaceMode(): SurfaceMode {
  try {
    const saved = window.localStorage.getItem(SURFACE_KEY);
    if (saved === 'glass' || saved === 'paper') return saved;
  } catch {
    /* 隐私模式忽略 */
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(min-width: 768px)').matches ? 'glass' : 'paper';
  }
  return 'paper';
}

/** 切换并持久化界面质感（宣纸 / 液态玻璃），广播事件以同步侧栏与设置页状态。 */
export function applySurfaceMode(mode: SurfaceMode, persist = true): SurfaceMode {
  document.documentElement.dataset.surface = mode;
  if (persist) {
    try {
      window.localStorage.setItem(SURFACE_KEY, mode);
    } catch {
      /* 隐私模式忽略 */
    }
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<SurfaceMode>(SURFACE_CHANGE_EVENT, { detail: mode }));
  }
  return mode;
}

export function resolveTheme(mode: ThemeMode): ResolvedTheme {
  if (mode === 'light' || mode === 'dark') return mode;
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'light';
  return window.matchMedia(DARK_QUERY).matches ? 'dark' : 'light';
}

/**
 * 原生壳里的状态栏图标明暗要跟主题走：白底配深图标，否则深色主题下图标糊在底色里。
 * 浏览器里没有该插件，静默跳过。
 */
async function syncStatusBar(theme: ResolvedTheme): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await StatusBar.setStyle({ style: theme === 'dark' ? Style.Dark : Style.Light });
  } catch {
    /* 插件不可用不影响界面，最坏情况只是状态栏对比度差一点 */
  }
}

/** 应用主题；返回实际生效的明暗，供调用方判断是否需要重绘。 */
export function applyTheme(mode: ThemeMode): ResolvedTheme {
  const theme = resolveTheme(mode);
  document.documentElement.dataset.theme = theme;
  void syncStatusBar(theme);
  return theme;
}

/**
 * 跟随系统时要监听变化：系统在日落切换深色，页面不重设就会停在旧配色。
 * 返回取消订阅函数，调用方在卸载时执行。
 */
export function watchSystemTheme(onChange: () => void): () => void {
  const media = window.matchMedia(DARK_QUERY);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}
