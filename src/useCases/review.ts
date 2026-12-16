/**
 * 记忆卡片用例编排：评分落库、一键撤销、手动建卡、编辑、暂停/恢复、重置与删除。
 *
 * 约定：所有写库均经 `writeAtomically()`，确保 `cards` 与 `reviewLogs` 一致，
 * 失败整体回滚。
 */
import { db, writeAtomically } from '@/db/db';
import { scheduler } from '@/domain/srs';
import type { Card, ReviewLog, ReviewRating, SubjectCode } from '@/schemas';

export interface ReviewUndoToken {
  prevCard: Card;
  logId: string;
  rating: ReviewRating;
}

export interface ReviewCardInput {
  card: Card;
  rating: ReviewRating;
  elapsedMs?: number;
  now?: number;
}

export interface ReviewCardResult {
  updatedCard: Card;
  log: ReviewLog;
  undo: ReviewUndoToken;
}

function makeLogId(cardId: string, now: number): string {
  return `rl_${cardId}_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function makeManualCardId(now: number): string {
  return `cd_manual_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

/** 对单张记忆卡进行四档自评，原子更新卡片并写入一条复习日志，返回撤销令牌。 */
export async function submitCardReview(input: ReviewCardInput): Promise<ReviewCardResult> {
  const now = input.now ?? Date.now();
  const elapsedMs = Math.max(0, Math.round(input.elapsedMs ?? 0));
  const prevCard: Card = { ...input.card };
  const next = scheduler.next(prevCard, input.rating, now);

  const updatedCard: Card = {
    ...prevCard,
    state: next.state,
    dueAt: next.dueAt,
    intervalDays: next.intervalDays,
    ease: next.ease,
    reps: next.reps,
    lapses: next.lapses,
    lastReviewedAt: now,
    updatedAt: now,
  };

  const log: ReviewLog = {
    id: makeLogId(prevCard.id, now),
    cardId: prevCard.id,
    rating: input.rating,
    prevState: prevCard.state,
    nextState: next.state,
    prevDueAt: prevCard.dueAt,
    nextDueAt: next.dueAt,
    intervalDays: next.intervalDays,
    elapsedMs,
    reviewedAt: now,
  };

  await writeAtomically(['cards', 'reviewLogs'], async () => {
    await db.cards.put(updatedCard);
    await db.reviewLogs.add(log);
  });

  return {
    updatedCard,
    log,
    undo: {
      prevCard,
      logId: log.id,
      rating: input.rating,
    },
  };
}

/** 撤销最近一次评分：原子恢复卡片到评分前状态并删掉对应复习日志。 */
export async function undoCardReview(token: ReviewUndoToken): Promise<void> {
  await writeAtomically(['cards', 'reviewLogs'], async () => {
    await db.cards.put(token.prevCard);
    await db.reviewLogs.delete(token.logId);
  });
}

export interface CreateManualCardInput {
  front: string;
  back: string;
  subjectId: SubjectCode | null;
  now?: number;
}

/** 手动新建自定义记忆卡（口诀、易混对比、个人法条笔记）。 */
export async function createManualCard(input: CreateManualCardInput): Promise<Card> {
  const front = input.front.trim().slice(0, 500);
  if (!front) throw new Error('卡片正面不能为空');
  const back = input.back.trim().slice(0, 4000);
  const now = input.now ?? Date.now();
  const id = makeManualCardId(now);

  const card: Card = {
    id,
    refType: 'knowledge',
    refId: id,
    subjectId: input.subjectId,
    front,
    back,
    state: 'new',
    dueAt: now,
    intervalDays: 0,
    ease: 2.5,
    reps: 0,
    lapses: 0,
    lastReviewedAt: null,
    suspendedReason: '',
    createdAt: now,
    updatedAt: now,
  };

  await writeAtomically(['cards'], async () => {
    await db.cards.add(card);
  });

  return card;
}

export interface UpdateCardContentInput {
  cardId: string;
  front: string;
  back: string;
  subjectId?: SubjectCode | null;
  now?: number;
}

/** 修改卡片正反面内容（保留全部记忆进度）。 */
export async function updateCardContent(input: UpdateCardContentInput): Promise<void> {
  const front = input.front.trim().slice(0, 500);
  if (!front) throw new Error('卡片正面不能为空');
  const back = input.back.trim().slice(0, 4000);
  const now = input.now ?? Date.now();

  await writeAtomically(['cards'], async () => {
    const patch: Partial<Card> = { front, back, updatedAt: now };
    if (input.subjectId !== undefined) patch.subjectId = input.subjectId;
    await db.cards.update(input.cardId, patch);
  });
}

/** 暂停或恢复一张卡片；恢复时按已有 reps 回到 review 或 new，并立即可复习。 */
export async function setCardSuspended(
  cardId: string,
  suspended: boolean,
  reason = '',
  now = Date.now(),
): Promise<void> {
  await writeAtomically(['cards'], async () => {
    const existing = await db.cards.get(cardId);
    if (!existing) return;
    if (suspended) {
      await db.cards.update(cardId, {
        state: 'suspended',
        suspendedReason: reason.trim().slice(0, 200),
        updatedAt: now,
      });
    } else {
      await db.cards.update(cardId, {
        state: existing.reps > 0 ? 'review' : 'new',
        dueAt: Math.min(existing.dueAt, now),
        suspendedReason: '',
        updatedAt: now,
      });
    }
  });
}

/** 重置单张卡片的记忆进度回到新卡状态。 */
export async function resetCardProgress(cardId: string, now = Date.now()): Promise<void> {
  await writeAtomically(['cards'], async () => {
    await db.cards.update(cardId, {
      state: 'new',
      dueAt: now,
      intervalDays: 0,
      ease: 2.5,
      reps: 0,
      lapses: 0,
      lastReviewedAt: null,
      suspendedReason: '',
      updatedAt: now,
    });
  });
}

/** 删除单张卡片及其关联复习日志。 */
export async function deleteCard(cardId: string): Promise<void> {
  await writeAtomically(['cards', 'reviewLogs'], async () => {
    await db.reviewLogs.where('cardId').equals(cardId).delete();
    await db.cards.delete(cardId);
  });
}
