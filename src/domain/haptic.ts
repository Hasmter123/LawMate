/**
 * 安全的触觉反馈封装（面向 Android WebView / 浏览器 navigator.vibrate）。
 *
 * - 统一收口平台能力检测与异常兜底，不支持震动的环境静默降级为 no-op。
 * - 常用节奏：
 *   - 滑动切题过阈值：haptic(10)
 *   - 答对反馈：haptic(15)
 *   - 答错双震：haptic([25, 45, 25])
 *   - 交卷印章落定：haptic(40)
 */
export type HapticPattern = number | number[];

export function haptic(pattern: HapticPattern): boolean {
  if (typeof navigator === 'undefined') return false;
  if (typeof navigator.vibrate !== 'function') return false;
  try {
    return Boolean(navigator.vibrate(pattern));
  } catch {
    return false;
  }
}
