/**
 * 安全的触觉反馈封装（面向 Android WebView / 浏览器 navigator.vibrate）。
 *
 * - 统一收口用户开关（默认开启，持久化到 localStorage）、平台能力检测与异常兜底；
 * - 不支持震动、处于省电模式或无权限 WebView 时静默降级为 no-op。
 * - 常用节奏：
 *   - 滑动切题首次过 25% 阈值：haptic(10)
 *   - 答对反馈：haptic(15)
 *   - 答错双震：haptic([25, 45, 25])
 *   - 交卷印章落定：haptic(40)
 */
export type HapticPattern = number | number[];

export const HAPTIC_ENABLED_KEY = 'lawmate.hapticEnabled.v1';

export function loadHapticEnabled(): boolean {
  try {
    const raw = window.localStorage.getItem(HAPTIC_ENABLED_KEY);
    if (raw === null) return true;
    return raw !== '0';
  } catch {
    return true;
  }
}

export function saveHapticEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(HAPTIC_ENABLED_KEY, enabled ? '1' : '0');
  } catch {
    // 隐私模式或存储受限时忽略
  }
}

export function haptic(pattern: HapticPattern): boolean {
  if (!loadHapticEnabled()) return false;
  if (typeof navigator === 'undefined') return false;
  if (typeof navigator.vibrate !== 'function') return false;
  try {
    return Boolean(navigator.vibrate(pattern));
  } catch {
    return false;
  }
}
