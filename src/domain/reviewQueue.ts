/**
 * 记忆复习队列与间隔预演（纯函数，不读时钟、不碰数据库）。
 *
 * 解决四个核心体验问题：
 * 1. 评分按钮上的预估间隔由 `scheduler.next` 实时推演，不再写死假数字；
 * 2. 生效设置中的 `dailyNewCards` 与 `dailyReviewLimit`，防止错题批量制卡后一天爆仓；
 * 3. 同轮点「忘记」的卡片自动延后到队列后段，避免原地死循环重放同一张卡；
 * 4. 识别「易忘卡（Leech，lapses >= 4）」并计算下一张到期卡的精确时间。
 */
import type { AppSettings, Card, ReviewLog, ReviewRating, SubjectCode } from '@/schemas';
import { DAY_MS, scheduler } from './srs';

/** 累计遗忘达到该次数视为「易忘卡（Leech）」，提醒用户拆卡或改写口诀。 */
export const LEECH_THRESHOLD = 4;

export interface RatingPreview {
  rating: ReviewRating;
  intervalDays: number;
  label: string;
}

export interface DailyReviewStats {
  /** 本次队列中可立即学习的卡片数（受每日配额与科目筛选约束）。 */
  dueNow: number;
  /** 本次队列里的重学中卡片数。 */
  relearningCount: number;
  /** 本次队列里的复习到期卡片数。 */
  reviewCount: number;
  /** 本次队列里的新卡数。 */
  newCount: number;
  /** 今日（0 点起）已完成的复习日志条数。 */
  reviewedToday: number;
  /** 今日（0 点起）已学习的新卡数。 */
  newToday: number;
  /** 当前筛选下全部已到期但未暂停的卡片总数（不受每日上限截断）。 */
  totalDueIgnoringLimits: number;
  /** 是否因为触发每日上限而截断了剩余到期卡片。 */
  hitDailyLimit: boolean;
  /** 当前筛选下「易忘卡」数量（不含已暂停）。 */
  leechCount: number;
  /** 下一张尚未到期的卡片时间戳（全部清零时展示给用户）。 */
  nextDueAt: number | null;
}

export interface DailyReviewQueueResult {
  queue: Card[];
  stats: DailyReviewStats;
}

export interface BuildQueueOptions {
  /** 按科目筛选；不传或 null 表示全部科目。 */
  subjectId?: SubjectCode | null;
  /** 主动突破每日新卡/复习上限继续学。 */
  ignoreLimits?: boolean;
  /**
   * 本轮刚点过「忘记」的卡片 ID 列表（按忘记先后顺序）。
   * 只要队列里还有其他待复习卡，这些卡会排在正常到期卡之后，避免原地死循环。
   */
  deferredCardIds?: readonly string[];
}

export function isLeech(card: Pick<Card, 'lapses'>): boolean {
  return card.lapses >= LEECH_THRESHOLD;
}

/** 把调度器算出的天数格式化成直观中文。 */
export function formatIntervalDays(days: number): string {
  if (days <= 0) return '本轮重学';
  if (days < 30) return `${days} 天`;
  if (days < 365) {
    const months = Math.round((days / 30) * 10) / 10;
    return Number.isInteger(months) ? `${months} 个月` : `${months.toFixed(1)} 个月`;
  }
  const years = Math.round((days / 365) * 10) / 10;
  return Number.isInteger(years) ? `${years} 年` : `${years.toFixed(1)} 年`;
}

/** 格式化「距离下一次到期还有多久」。 */
export function formatTimeUntil(targetMs: number, now: number): string {
  const diff = targetMs - now;
  if (diff <= 0) return '即将到期';
  const minutes = Math.ceil(diff / 60_000);
  if (minutes < 60) return `${minutes} 分钟后`;
  const hours = Math.round(diff / 3_600_000);
  if (hours < 24) return `${hours} 小时后`;
  const days = Math.round(diff / DAY_MS);
  return `${formatIntervalDays(days)}后`;
}

/** 实时预演当前卡片在四档评分下的真实下一次间隔。 */
export function previewRatingIntervals(
  card: Pick<Card, 'state' | 'dueAt' | 'intervalDays' | 'ease' | 'reps' | 'lapses'>,
  now: number,
): Record<ReviewRating, RatingPreview> {
  const ratings: ReviewRating[] = [0, 1, 2, 3];
  const out = {} as Record<ReviewRating, RatingPreview>;
  for (const rating of ratings) {
    const next = scheduler.next(card, rating, now);
    out[rating] = {
      rating,
      intervalDays: next.intervalDays,
      label: formatIntervalDays(next.intervalDays),
    };
  }
  return out;
}

/** 取给定时间戳所在本地自然日的 00:00:00.000。 */
export function startOfLocalDay(now: number): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/**
 * 构建当日复习队列：
 * - 排除 `suspended` 卡片；
 * - 统计今日（本地 0 点起）已复习数与已学新卡数；
 * - 按「重学中 → 复习到期（逾期优先） → 新卡（建卡先后）」排期，并按每日配额截断；
 * - 将本轮刚「忘记」的卡移到队列后段，避免原地卡死在同一张卡。
 */
export function buildDailyReviewQueue(
  cards: readonly Card[],
  logs: readonly ReviewLog[],
  settings: Pick<AppSettings, 'dailyNewCards' | 'dailyReviewLimit'>,
  now: number,
  options: BuildQueueOptions = {},
): DailyReviewQueueResult {
  const { subjectId = null, ignoreLimits = false, deferredCardIds = [] } = options;

  const dayStart = startOfLocalDay(now);
  let reviewedToday = 0;
  let newToday = 0;
  for (const log of logs) {
    if (log.reviewedAt >= dayStart) {
      reviewedToday += 1;
      if (log.prevState === 'new') newToday += 1;
    }
  }

  const scoped = cards.filter(
    (c) => c.state !== 'suspended' && (subjectId === null || c.subjectId === subjectId),
  );

  const relearning: Card[] = [];
  const reviewDue: Card[] = [];
  const newDue: Card[] = [];
  let nextDueAt: number | null = null;
  let leechCount = 0;

  for (const card of scoped) {
    if (isLeech(card)) leechCount += 1;
    if (card.dueAt > now) {
      if (nextDueAt === null || card.dueAt < nextDueAt) nextDueAt = card.dueAt;
      continue;
    }
    if (card.state === 'relearning' || card.state === 'learning') {
      relearning.push(card);
    } else if (card.state === 'new') {
      newDue.push(card);
    } else {
      reviewDue.push(card);
    }
  }

  // 逾期越久越靠前；新卡按建卡先后学
  relearning.sort((a, b) => a.dueAt - b.dueAt);
  reviewDue.sort((a, b) => a.dueAt - b.dueAt);
  newDue.sort((a, b) => a.createdAt - b.createdAt || a.dueAt - b.dueAt);

  const totalDueIgnoringLimits = relearning.length + reviewDue.length + newDue.length;

  let pickedReview: Card[];
  let pickedNew: Card[];

  if (ignoreLimits) {
    pickedReview = reviewDue;
    pickedNew = newDue;
  } else {
    const remainingTotal = Math.max(0, settings.dailyReviewLimit - reviewedToday);
    pickedReview = reviewDue.slice(0, remainingTotal);
    const remainingAfterReview = Math.max(0, remainingTotal - pickedReview.length);
    const remainingNew = Math.max(0, settings.dailyNewCards - newToday);
    pickedNew = newDue.slice(0, Math.min(remainingNew, remainingAfterReview));
  }

  // 重学中始终保留，不因配额截断而丢掉当天刚忘的卡
  const combined = [...relearning, ...pickedReview, ...pickedNew];

  // 本轮刚忘过的卡放到后面，且按忘记先后排列，确保先穿插其他卡再回来重学
  const deferredOrder = new Map<string, number>();
  deferredCardIds.forEach((id, idx) => deferredOrder.set(id, idx));

  const front: Card[] = [];
  const tail: Card[] = [];
  for (const card of combined) {
    if (deferredOrder.has(card.id)) {
      tail.push(card);
    } else {
      front.push(card);
    }
  }
  tail.sort((a, b) => (deferredOrder.get(a.id) ?? 0) - (deferredOrder.get(b.id) ?? 0));
  const queue = [...front, ...tail];

  return {
    queue,
    stats: {
      dueNow: queue.length,
      relearningCount: relearning.length,
      reviewCount: pickedReview.length,
      newCount: pickedNew.length,
      reviewedToday,
      newToday,
      totalDueIgnoringLimits,
      hitDailyLimit: !ignoreLimits && queue.length < totalDueIgnoringLimits,
      leechCount,
      nextDueAt,
    },
  };
}
