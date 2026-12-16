/**
 * 刷题卡片左右滑动切题的物理计算（纯函数，便于单测验证边界阻尼与阈值）。
 */
export type SwipeLock = 'undecided' | 'horizontal' | 'vertical';
export type SwipeDirection = 'next' | 'prev';

/** 水平接管阈值（px）：仅当 |deltaX| > |deltaY| 且超过 10px 时锁定为水平拖拽。 */
export const SWIPE_LOCK_PX = 10;
/** 触发切题的屏幕宽度比例阈值。 */
export const SWIPE_COMMIT_RATIO = 0.25;
/** 快速轻扫的速度阈值（px/ms）与最小位移（px）。 */
export const SWIPE_FAST_VELOCITY = 0.45;
export const SWIPE_FAST_MIN_PX = 42;
/** 首/末题越界阻尼系数。 */
export const SWIPE_BOUNDARY_DAMPING = 0.3;
/** 跟手倾角系数（deg/px）。 */
export const SWIPE_ROTATE_FACTOR = 0.015;

export function resolveSwipeLock(dx: number, dy: number): SwipeLock {
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (absX <= SWIPE_LOCK_PX && absY <= SWIPE_LOCK_PX) return 'undecided';
  if (absX > absY && absX > SWIPE_LOCK_PX) return 'horizontal';
  return 'vertical';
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
  const rotateDeg = effectiveDx * SWIPE_ROTATE_FACTOR;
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
