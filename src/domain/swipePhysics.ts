/**
 * 刷题卡片左右滑动切题的物理计算与手势仲裁（纯函数，便于单测验证边界阻尼与阈值）。
 */
export type SwipeLock = 'undecided' | 'horizontal' | 'vertical';
export type SwipeDirection = 'next' | 'prev';

/** 水平接管阈值（px）：首次移动超过 10px 时判定方向。 */
export const SWIPE_LOCK_PX = 10;
/** 方向锁定偏置：仅当 |deltaX| > |deltaY| * 1.2 时才锁定为水平切题拖拽，防止斜向滚动误抢占。 */
export const SWIPE_HORIZONTAL_BIAS = 1.2;
/** Android 系统侧滑返回避让安全边距（px）：左右边缘 28px 内不接管。 */
export const SWIPE_EDGE_GUARD_PX = 28;
/** 触发切题的容器宽度比例阈值。 */
export const SWIPE_COMMIT_RATIO = 0.25;
/** 快速轻甩的速度阈值（px/ms）与最小位移（px）。 */
export const SWIPE_FAST_VELOCITY = 0.45;
export const SWIPE_FAST_MIN_PX = 40;
/** 首/末题越界阻尼系数。 */
export const SWIPE_BOUNDARY_DAMPING = 0.3;
/** 跟手倾角系数（deg/px）与最大倾角上限（±2deg，防止晕眩）。 */
export const SWIPE_ROTATE_FACTOR = 0.015;
export const SWIPE_MAX_ROTATE_DEG = 2;
/** 水平拖拽结束后的合成 click 拦截窗口（ms），防止松手误选选项。 */
export const SWIPE_CLICK_SUPPRESS_MS = 320;
/** 切题滑出与滑入时长（ms）与缓动曲线。 */
export const SWIPE_EXIT_MS = 200;
export const SWIPE_ENTER_MS = 220;
export const SWIPE_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';

/** 判断触摸起点是否位于 Android 系统侧滑返回安全区（左右各 28px）。 */
export function isSystemEdgeTouch(clientX: number, viewportWidth: number): boolean {
  if (viewportWidth <= 0) return false;
  return clientX < SWIPE_EDGE_GUARD_PX || clientX > viewportWidth - SWIPE_EDGE_GUARD_PX;
}

export function resolveSwipeLock(dx: number, dy: number): SwipeLock {
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (absX <= SWIPE_LOCK_PX && absY <= SWIPE_LOCK_PX) return 'undecided';
  if (absX > SWIPE_LOCK_PX && absX > absY * SWIPE_HORIZONTAL_BIAS) return 'horizontal';
  return 'vertical';
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export interface SwipeFrame {
  effectiveDx: number;
  rotateDeg: number;
  opacity: number;
  isBoundary: boolean;
  crossedThreshold: boolean;
}

export function computeSwipeFrame(params: {
  dx: number;
  containerWidth: number;
  canGoPrev: boolean;
  canGoNext: boolean;
}): SwipeFrame {
  const { dx, containerWidth, canGoPrev, canGoNext } = params;
  const width = Math.max(containerWidth, 320);
  const isBoundary = (dx > 0 && !canGoPrev) || (dx < 0 && !canGoNext);
  const effectiveDx = isBoundary ? dx * SWIPE_BOUNDARY_DAMPING : dx;
  const rotateDeg = clamp(
    effectiveDx * SWIPE_ROTATE_FACTOR,
    -SWIPE_MAX_ROTATE_DEG,
    SWIPE_MAX_ROTATE_DEG,
  );
  const opacity = Math.max(0.76, 1 - Math.abs(effectiveDx) / (width * 1.6));
  const crossedThreshold = !isBoundary && Math.abs(dx) >= width * SWIPE_COMMIT_RATIO;
  return {
    effectiveDx,
    rotateDeg,
    opacity,
    isBoundary,
    crossedThreshold,
  };
}

export type SwipeReleaseOutcome =
  | { kind: 'commit'; direction: SwipeDirection }
  | { kind: 'boundary'; edge: 'start' | 'end'; notify: boolean }
  | { kind: 'rebound' };

export function evaluateSwipeRelease(params: {
  dx: number;
  elapsedMs: number;
  containerWidth: number;
  canGoPrev: boolean;
  canGoNext: boolean;
}): SwipeReleaseOutcome {
  const { dx, elapsedMs, containerWidth, canGoPrev, canGoNext } = params;
  const width = Math.max(containerWidth, 320);

  if (dx > 0 && !canGoPrev) {
    return { kind: 'boundary', edge: 'start', notify: Math.abs(dx) >= 24 };
  }
  if (dx < 0 && !canGoNext) {
    return { kind: 'boundary', edge: 'end', notify: Math.abs(dx) >= 24 };
  }

  const absX = Math.abs(dx);
  const velocity = absX / Math.max(1, elapsedMs);
  const reachedDistance = absX > width * SWIPE_COMMIT_RATIO;
  const reachedFlick = absX >= SWIPE_FAST_MIN_PX && velocity >= SWIPE_FAST_VELOCITY;

  if (reachedDistance || reachedFlick) {
    return { kind: 'commit', direction: dx < 0 ? 'next' : 'prev' };
  }
  return { kind: 'rebound' };
}
