import { beforeEach, describe, expect, it } from 'vitest';

import { db } from '@/db/db';
import {
  buildDailyReviewQueue,
  formatIntervalDays,
  formatTimeUntil,
  isLeech,
  LEECH_THRESHOLD,
  previewRatingIntervals,
} from '@/domain/reviewQueue';
import { DAY_MS } from '@/domain/srs';
import type { Card, ReviewLog } from '@/schemas';
import {
  createManualCard,
  deleteCard,
  resetCardProgress,
  setCardSuspended,
  submitCardReview,
  undoCardReview,
  updateCardContent,
} from '@/useCases/review';

const NOW = new Date(2026, 10, 28, 10, 0, 0).getTime();

function makeCard(over: Partial<Card> & { id: string }): Card {
  return {
    refType: 'knowledge',
    refId: over.id,
    subjectId: 'criminal-law',
    front: `题干 ${over.id}`,
    back: `解析 ${over.id}`,
    state: 'new',
    dueAt: NOW - 1000,
    intervalDays: 0,
    ease: 2.5,
    reps: 0,
    lapses: 0,
    lastReviewedAt: null,
    suspendedReason: '',
    createdAt: NOW - 10_000,
    updatedAt: NOW - 10_000,
    ...over,
  };
}

function makeLog(over: Partial<ReviewLog> & { id: string; cardId: string }): ReviewLog {
  return {
    rating: 2,
    prevState: 'review',
    nextState: 'review',
    prevDueAt: NOW - DAY_MS,
    nextDueAt: NOW + DAY_MS,
    intervalDays: 1,
    elapsedMs: 1200,
    reviewedAt: NOW - 60_000,
    ...over,
  };
}

describe('reviewQueue · 间隔预演与格式化', () => {
  it('四档实时预演与 SM-2 调度器一致（新卡 vs 成熟卡）', () => {
    const newCard = makeCard({ id: 'c1', state: 'new', reps: 0, intervalDays: 0, ease: 2.5 });
    const pNew = previewRatingIntervals(newCard, NOW);
    expect(pNew[0]).toMatchObject({ intervalDays: 0, label: '本轮重学' });
    expect(pNew[1]).toMatchObject({ intervalDays: 1, label: '1 天' });
    expect(pNew[2]).toMatchObject({ intervalDays: 1, label: '1 天' });
    expect(pNew[3]).toMatchObject({ intervalDays: 4, label: '4 天' });

    const matureCard = makeCard({ id: 'c2', state: 'review', reps: 3, intervalDays: 15, ease: 2.5 });
    const pMature = previewRatingIntervals(matureCard, NOW);
    expect(pMature[0].label).toBe('本轮重学');
    expect(pMature[1]).toMatchObject({ intervalDays: 18, label: '18 天' });
    expect(pMature[2]).toMatchObject({ intervalDays: 38, label: '1.3 个月' });
    expect(pMature[3].intervalDays).toBe(52);
  });

  it('formatIntervalDays 与 formatTimeUntil 覆盖天/月/年与分钟/小时', () => {
    expect(formatIntervalDays(0)).toBe('本轮重学');
    expect(formatIntervalDays(6)).toBe('6 天');
    expect(formatIntervalDays(60)).toBe('2 个月');
    expect(formatIntervalDays(365)).toBe('1 年');

    expect(formatTimeUntil(NOW + 25 * 60_000, NOW)).toBe('25 分钟后');
    expect(formatTimeUntil(NOW + 5 * 3_600_000, NOW)).toBe('5 小时后');
    expect(formatTimeUntil(NOW + 3 * DAY_MS, NOW)).toBe('3 天后');
  });
});

describe('reviewQueue · 每日配额、优先级与防死循环', () => {
  it('按「重学中 → 复习到期（逾期优先） → 新卡」排序，并排除已暂停卡片', () => {
    const cards = [
      makeCard({ id: 'new_2', state: 'new', createdAt: NOW - 2000 }),
      makeCard({ id: 'new_1', state: 'new', createdAt: NOW - 5000 }),
      makeCard({ id: 'rev_late', state: 'review', dueAt: NOW - 3 * DAY_MS, reps: 2 }),
      makeCard({ id: 'rev_recent', state: 'review', dueAt: NOW - 1000, reps: 1 }),
      makeCard({ id: 'relearn', state: 'relearning', dueAt: NOW - 500, lapses: 1 }),
      makeCard({ id: 'susp', state: 'suspended', dueAt: NOW - DAY_MS }),
      makeCard({ id: 'future', state: 'review', dueAt: NOW + 2 * DAY_MS, reps: 2 }),
    ];

    const { queue, stats } = buildDailyReviewQueue(
      cards,
      [],
      { dailyNewCards: 20, dailyReviewLimit: 200 },
      NOW,
    );

    expect(queue.map((c) => c.id)).toEqual([
      'relearn',
      'rev_late',
      'rev_recent',
      'new_1',
      'new_2',
    ]);
    expect(stats.dueNow).toBe(5);
    expect(stats.relearningCount).toBe(1);
    expect(stats.reviewCount).toBe(2);
    expect(stats.newCount).toBe(2);
    expect(stats.nextDueAt).toBe(NOW + 2 * DAY_MS);
    expect(stats.hitDailyLimit).toBe(false);
  });

  it('严格遵守 dailyNewCards 与 dailyReviewLimit，且支持 ignoreLimits 突破上限', () => {
    const cards = [
      makeCard({ id: 'n1', state: 'new', createdAt: NOW - 3000 }),
      makeCard({ id: 'n2', state: 'new', createdAt: NOW - 2000 }),
      makeCard({ id: 'n3', state: 'new', createdAt: NOW - 1000 }),
      makeCard({ id: 'r1', state: 'review', dueAt: NOW - 2000, reps: 1 }),
      makeCard({ id: 'r2', state: 'review', dueAt: NOW - 1000, reps: 1 }),
    ];
    const todayLogs = [
      makeLog({ id: 'l1', cardId: 'old_new', prevState: 'new', reviewedAt: NOW - 10_000 }),
    ];

    const limited = buildDailyReviewQueue(
      cards,
      todayLogs,
      { dailyNewCards: 2, dailyReviewLimit: 4 },
      NOW,
    );
    // 今日已学 1 张新卡 → 剩余总配额 3（2 张复习 + 1 张新卡）
    expect(limited.queue.map((c) => c.id)).toEqual(['r1', 'r2', 'n1']);
    expect(limited.stats.hitDailyLimit).toBe(true);
    expect(limited.stats.totalDueIgnoringLimits).toBe(5);

    const unlimited = buildDailyReviewQueue(
      cards,
      todayLogs,
      { dailyNewCards: 2, dailyReviewLimit: 4 },
      NOW,
      { ignoreLimits: true },
    );
    expect(unlimited.queue).toHaveLength(5);
    expect(unlimited.stats.hitDailyLimit).toBe(false);
  });

  it('本轮点「忘记」的卡片延后到队尾，避免原地死循环', () => {
    const cards = [
      makeCard({ id: 'forgot_1', state: 'relearning', dueAt: NOW, lapses: 1 }),
      makeCard({ id: 'other_1', state: 'review', dueAt: NOW - 1000, reps: 1 }),
      makeCard({ id: 'other_2', state: 'new', dueAt: NOW - 500 }),
    ];

    const { queue } = buildDailyReviewQueue(
      cards,
      [],
      { dailyNewCards: 20, dailyReviewLimit: 200 },
      NOW,
      { deferredCardIds: ['forgot_1'] },
    );

    expect(queue.map((c) => c.id)).toEqual(['other_1', 'other_2', 'forgot_1']);
  });

  it('支持按科目筛选与易忘卡（Leech）识别', () => {
    const cards = [
      makeCard({ id: 'crim_leech', subjectId: 'criminal-law', lapses: LEECH_THRESHOLD }),
      makeCard({ id: 'civil_ok', subjectId: 'civil-law', lapses: 1 }),
    ];

    expect(isLeech(cards[0]!)).toBe(true);
    expect(isLeech(cards[1]!)).toBe(false);

    const res = buildDailyReviewQueue(
      cards,
      [],
      { dailyNewCards: 20, dailyReviewLimit: 200 },
      NOW,
      { subjectId: 'criminal-law' },
    );
    expect(res.queue.map((c) => c.id)).toEqual(['crim_leech']);
    expect(res.stats.leechCount).toBe(1);
  });
});

describe('useCases/review · 评分、撤销与卡片 CRUD 集成', () => {
  beforeEach(async () => {
    await Promise.all([db.cards.clear(), db.reviewLogs.clear()]);
  });

  it('submitCardReview 写入真实 elapsedMs，undoCardReview 原子回滚卡片与日志', async () => {
    const created = await createManualCard({
      front: '正当防卫的成立条件',
      back: '起因、时间、对象、主观、限度',
      subjectId: 'criminal-law',
      now: NOW,
    });

    const result = await submitCardReview({
      card: created,
      rating: 2,
      elapsedMs: 4200,
      now: NOW + 5000,
    });

    expect(result.updatedCard.state).toBe('review');
    expect(result.updatedCard.intervalDays).toBe(1);
    expect(result.log.elapsedMs).toBe(4200);
    expect(await db.reviewLogs.count()).toBe(1);

    await undoCardReview(result.undo);
    const restored = await db.cards.get(created.id);
    expect(restored?.state).toBe('new');
    expect(restored?.reps).toBe(0);
    expect(restored?.intervalDays).toBe(0);
    expect(await db.reviewLogs.count()).toBe(0);
  });

  it('编辑内容保留记忆进度；暂停/恢复、重置进度与删除均正常工作', async () => {
    const card = await createManualCard({
      front: '旧正面',
      back: '旧背面',
      subjectId: 'civil-law',
      now: NOW,
    });
    const reviewed = await submitCardReview({ card, rating: 3, now: NOW + 1000 });
    expect(reviewed.updatedCard.intervalDays).toBe(4);

    await updateCardContent({
      cardId: card.id,
      front: '新正面',
      back: '新背面口诀',
      subjectId: 'criminal-law',
      now: NOW + 2000,
    });
    const edited = await db.cards.get(card.id);
    expect(edited?.front).toBe('新正面');
    expect(edited?.subjectId).toBe('criminal-law');
    expect(edited?.intervalDays).toBe(4); // 进度未丢

    await setCardSuspended(card.id, true, '太熟了', NOW + 3000);
    expect((await db.cards.get(card.id))?.state).toBe('suspended');

    await setCardSuspended(card.id, false, '', NOW + 4000);
    expect((await db.cards.get(card.id))?.state).toBe('review');

    await resetCardProgress(card.id, NOW + 5000);
    const reset = await db.cards.get(card.id);
    expect(reset?.state).toBe('new');
    expect(reset?.reps).toBe(0);
    expect(reset?.ease).toBe(2.5);

    await deleteCard(card.id);
    expect(await db.cards.get(card.id)).toBeUndefined();
    expect(await db.reviewLogs.where('cardId').equals(card.id).count()).toBe(0);
  });
});
