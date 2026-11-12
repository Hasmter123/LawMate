/**
 * SM-2 变体调度器（ADR 0005）。纯函数：不读时钟、不碰数据库，`now` 由调用方注入，
 * 因此每条间隔序列都能在测试里锁死。换 FSRS 时只改这里，cards/reviewLogs 字段不动。
 */
import type { Card, ReviewRating } from '@/schemas';

export const DAY_MS = 86_400_000;

const EASE_MIN = 1.3;
const EASE_MAX = 2.8;
/** 间隔上限 730 天：再长就失去复习意义，也便于导出时肉眼检查。 */
const INTERVAL_MAX = 730;

/** 调度只读这 6 个字段，整张 Card 可直接传进来。 */
export type SrsState = Pick<Card, 'state' | 'dueAt' | 'intervalDays' | 'ease' | 'reps' | 'lapses'>;

function clampEase(ease: number): number {
  return Math.min(EASE_MAX, Math.max(EASE_MIN, ease));
}

/** 毕业后的间隔：最少 1 天，最多 730 天。 */
function clampInterval(days: number): number {
  return Math.min(INTERVAL_MAX, Math.max(1, Math.round(days)));
}

/** rating 1/2/3 的公共出口：进入 review 状态并推进 reps。 */
function graduate(days: number, ease: number, reps: number, lapses: number, now: number): SrsState {
  const intervalDays = clampInterval(days);
  return {
    state: 'review',
    dueAt: now + intervalDays * DAY_MS,
    intervalDays,
    ease: clampEase(ease),
    reps: reps + 1,
    lapses,
  };
}

export function next(card: SrsState, rating: ReviewRating, now: number): SrsState {
  const { intervalDays, ease, reps, lapses } = card;

  // 忘记：不计入毕业间隔，回到 relearning 并当天再次到期，同时累加 lapses。
  if (rating === 0) {
    return {
      state: 'relearning',
      dueAt: now,
      intervalDays: 0,
      ease: clampEase(ease - 0.2),
      reps: 0,
      lapses: lapses + 1,
    };
  }

  if (rating === 1) {
    return graduate(reps === 0 ? 1 : Math.max(1, Math.round(intervalDays * 1.2)), ease - 0.15, reps, lapses, now);
  }

  if (rating === 2) {
    return graduate(
      reps === 0 ? 1 : reps === 1 ? 6 : Math.round(intervalDays * ease),
      ease,
      reps,
      lapses,
      now,
    );
  }

  // 容易：先把 ease 抬上去再乘算间隔，与原 SM-2 用"新 EF"推算下一间隔一致。
  const easeUp = clampEase(ease + 0.15);
  return graduate(reps === 0 ? 4 : Math.round(intervalDays * easeUp * 1.3), easeUp, reps, lapses, now);
}

export const scheduler = { next };
