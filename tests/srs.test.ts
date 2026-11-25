import { describe, expect, it } from 'vitest';

import { DAY_MS, next as schedule } from '@/domain/srs';
import type { SrsState } from '@/domain/srs';

/**
 * SM-2 变体调度器（ADR 0005）的间隔序列锁定用例。
 *
 * 为什么必须单独锁这一组：`src/domain/srs.ts` 是全项目唯一的调度实现，
 * 但它只被 `src/pages/ReviewCard.tsx` 直接调用，没有经过 useCases，
 * 也没有任何现有用例覆盖 —— 于是 PRD 阶段 2 的「SM-2 间隔序列有用例锁定」
 * 这一条一直悬空。这里用固定时钟穷举四档评分 × 各阶段，把间隔与 ease 钉死。
 *
 * 四档：0 忘记 / 1 困难 / 2 良好 / 3 容易。
 */

const NOW = 1_730_000_000_000; // 固定时钟：调度器不读时钟，now 由调用方注入

function state(over: Partial<SrsState> = {}): SrsState {
  return {
    state: 'new',
    dueAt: 0,
    intervalDays: 0,
    ease: 2.5,
    reps: 0,
    lapses: 0,
    ...over,
  };
}

describe('srs.next · 忘记（0）', () => {
  it('回到 relearning：当天到期、间隔归零、lapses+1、reps 重置', () => {
    const out = schedule(state({ state: 'review', intervalDays: 12, reps: 4 }), 0, NOW);

    expect(out).toMatchObject({
      state: 'relearning',
      dueAt: NOW,
      intervalDays: 0,
      ease: 2.3,
      reps: 0,
      lapses: 1,
    });
  });

  it('连续忘记持续累加 lapses 并压低 ease', () => {
    const once = schedule(state(), 0, NOW);
    const twice = schedule(once, 0, NOW);

    expect(twice.lapses).toBe(2);
    expect(twice.ease).toBeCloseTo(2.1, 10);
  });
});

describe('srs.next · 困难（1）', () => {
  it('新卡毕业后间隔 1 天，ease -0.15', () => {
    const out = schedule(state(), 1, NOW);

    expect(out).toMatchObject({ state: 'review', intervalDays: 1, reps: 1 });
    expect(out.ease).toBeCloseTo(2.35, 10);
    expect(out.dueAt).toBe(NOW + 1 * DAY_MS);
  });

  it('已有间隔时只小幅拉长（×1.2）', () => {
    const out = schedule(state({ state: 'review', intervalDays: 6, reps: 1 }), 1, NOW);

    expect(out.intervalDays).toBe(7); // round(6 × 1.2)
    expect(out.dueAt).toBe(NOW + 7 * DAY_MS);
  });
});

describe('srs.next · 良好（2）', () => {
  it('固定梯度：1 天 → 6 天 → 之后乘 ease', () => {
    const first = schedule(state(), 2, NOW);
    const second = schedule(first, 2, NOW);
    const third = schedule(second, 2, NOW);

    expect(first.intervalDays).toBe(1);
    expect(second.intervalDays).toBe(6);
    expect(third.intervalDays).toBe(15); // round(6 × 2.5)
    expect(third.ease).toBeCloseTo(2.5, 10); // 良好不改 ease
  });
});

describe('srs.next · 容易（3）', () => {
  it('新卡直接给 4 天，ease 先抬到 2.65', () => {
    const out = schedule(state(), 3, NOW);

    expect(out).toMatchObject({ state: 'review', intervalDays: 4, reps: 1 });
    expect(out.ease).toBeCloseTo(2.65, 10);
  });

  it('已有间隔时用抬高后的 ease 再乘 1.3', () => {
    const out = schedule(state({ state: 'review', intervalDays: 6, reps: 2 }), 3, NOW);

    expect(out.ease).toBeCloseTo(2.65, 10);
    expect(out.intervalDays).toBe(21); // round(6 × 2.65 × 1.3) = round(20.67)
  });
});

describe('srs.next · 钳制边界', () => {
  it('ease 下界 1.3：再忘也不会掉到 1.2', () => {
    const out = schedule(state({ ease: 1.4 }), 0, NOW);
    expect(out.ease).toBe(1.3);
  });

  it('ease 上界 2.8：容易档不会超过 2.8', () => {
    const out = schedule(state({ ease: 2.75 }), 3, NOW);
    expect(out.ease).toBe(2.8);
  });

  it('间隔上限 730 天', () => {
    const out = schedule(state({ state: 'review', intervalDays: 700, reps: 5, ease: 2.8 }), 2, NOW);
    expect(out.intervalDays).toBe(730);
    expect(out.dueAt).toBe(NOW + 730 * DAY_MS);
  });

  it('毕业间隔最小 1 天：间隔为 0 时不会算出 0 天', () => {
    const out = schedule(state({ state: 'learning', intervalDays: 0, reps: 2 }), 1, NOW);
    expect(out.intervalDays).toBe(1);
  });
});

describe('srs.next · 不变式', () => {
  it('连续复习的间隔单调不降（新卡 → 良好 → 良好 → 容易 → 容易）', () => {
    let card = state();
    const ladder: number[] = [];

    for (const rating of [2, 2, 3, 3] as const) {
      card = schedule(card, rating, NOW);
      ladder.push(card.intervalDays);
    }

    expect(ladder).toEqual([1, 6, 21, 76]); // 1 → 6 → round(6×2.65×1.3)=21 → round(21×2.8×1.3)=76
    for (let i = 1; i < ladder.length; i += 1) {
      expect(ladder[i]).toBeGreaterThanOrEqual(ladder[i - 1] as number);
    }
  });

  it('除「忘记」外，任何评分的间隔都落在 [1, 730]、ease 都落在 [1.3, 2.8]', () => {
    for (const rating of [0, 1, 2, 3] as const) {
      for (const intervalDays of [0, 1, 6, 100, 700]) {
        for (const ease of [1.3, 2.5, 2.8]) {
          const out = schedule(state({ state: 'review', intervalDays, ease, reps: 3 }), rating, NOW);
          expect(out.ease).toBeGreaterThanOrEqual(1.3);
          expect(out.ease).toBeLessThanOrEqual(2.8);
          if (rating === 0) {
            expect(out.intervalDays).toBe(0);
          } else {
            expect(out.intervalDays).toBeGreaterThanOrEqual(1);
            expect(out.intervalDays).toBeLessThanOrEqual(730);
          }
        }
      }
    }
  });

  it('纯函数：不改动传入的卡片', () => {
    const input = state({ state: 'review', intervalDays: 6, reps: 2 });
    const snapshot = { ...input };

    schedule(input, 3, NOW);

    expect(input).toEqual(snapshot);
  });
});
