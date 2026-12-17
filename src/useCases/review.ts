/**
 * 记忆卡片用例编排：评分落库、一键撤销、手动建卡、编辑、暂停/恢复、重置与删除。
 *
 * 约定：所有写库均经 `writeAtomically()`，确保 `cards` 与 `reviewLogs` 一致，
 * 失败整体回滚。
 */
import { db, writeAtomically, type LawMateDB } from '@/db/db';
import {
  distillAtomicCardOffline,
  distillLegacyCardOffline,
  parseAtomicCardJson,
  type AtomicCardDraft,
} from '@/domain/atomicCard';
import { hasClozeSyntax, type CardType } from '@/domain/cloze';
import { BUILT_IN_CLOZE_PERIOD_SEEDS } from '@/domain/clozeSeeds';
import { scheduler } from '@/domain/srs';
import {
  standardCardId,
  standardClozeCardId,
  type Card,
  type CaseEntry,
  type KnowledgeStandard,
  type Question,
  type ReviewLog,
  type ReviewRating,
  type Statute,
  type SubjectCode,
} from '@/schemas';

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

  const MS_PER_DAY = 86_400_000;
  const elapsedDays =
    prevCard.lastReviewedAt !== null
      ? Number((Math.max(0, now - prevCard.lastReviewedAt) / MS_PER_DAY).toFixed(4))
      : 0;

  const log: ReviewLog = {
    id: makeLogId(prevCard.id, now),
    cardId: prevCard.id,
    rating: input.rating,
    prevState: prevCard.state,
    nextState: next.state,
    prevDueAt: prevCard.dueAt,
    nextDueAt: next.dueAt,
    intervalDays: next.intervalDays,
    state: prevCard.state,
    elapsedDays,
    scheduledDays: next.intervalDays,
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
  cardType?: CardType;
  contrastNote?: string;
  pitfallNote?: string;
  sourceQuestionId?: string | null;
  tags?: string[];
  subjectId: SubjectCode | null;
  now?: number;
}

/** 手动新建自定义记忆卡（支持标准原子卡与 `{{...}}` 遮字挖空卡）。 */
export async function createManualCard(input: CreateManualCardInput): Promise<Card> {
  const front = input.front.trim().slice(0, 500);
  if (!front) throw new Error('卡片正面不能为空');
  const back = input.back.trim().slice(0, 4000);
  const pitfallNote = (input.pitfallNote ?? '').trim().slice(0, 500);
  const contrastNote = (input.contrastNote ?? '').trim().slice(0, 500);
  const cardType: CardType = input.cardType ?? (hasClozeSyntax(front) ? 'cloze' : 'standard');
  const now = input.now ?? Date.now();
  const id = makeManualCardId(now);

  const card: Card = {
    id,
    refType: input.sourceQuestionId ? 'question' : 'knowledge',
    refId: input.sourceQuestionId ?? id,
    subjectId: input.subjectId,
    front,
    back,
    frontTitle: cardType === 'cloze' ? undefined : front.slice(0, 120),
    backRule: back,
    pitfallNote: pitfallNote || undefined,
    cardType,
    contrastNote: contrastNote || undefined,
    sourceQuestionId: input.sourceQuestionId ?? null,
    tags: input.tags ?? [],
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

export interface CreateAtomicCardResult {
  card: Card;
  created: boolean;
}

/**
 * 从错题生成（或更新）原子化 SM-2 记忆卡：
 * - 不复制原题干故事、不出现 A/B/C/D 选项；
 * - 若传了 `draft`（例如来自 AI JSON 解析），直接落库；否则走本地离线提炼器；
 * - 同一原题默认幂等（已有未删除卡片时，若传了新 draft 则更新内容并保留 SM-2 进度，否则直接复用）。
 */
export async function createAtomicCardFromQuestion(input: {
  question: Question;
  userAnswer?: readonly string[];
  draft?: AtomicCardDraft;
  now?: number;
}): Promise<CreateAtomicCardResult> {
  const now = input.now ?? Date.now();
  const cardId = `cd_q_${input.question.id}`;
  const draft = input.draft ?? distillAtomicCardOffline(input.question, input.userAnswer ?? []);

  let savedCard!: Card;
  let created = false;

  await writeAtomically(['cards'], async () => {
    const existing = await db.cards.get(cardId);
    if (existing) {
      if (input.draft) {
        savedCard = {
          ...existing,
          front: draft.frontTitle,
          back: draft.backRule,
          frontTitle: draft.frontTitle,
          backRule: draft.backRule,
          pitfallNote: draft.pitfallNote,
          lawRef: draft.lawRef,
          needsRefactor: false,
          sourceQuestionId: input.question.id,
          tags: draft.tags,
          updatedAt: now,
        };
        await db.cards.put(savedCard);
      } else {
        savedCard = existing;
      }
      return;
    }

    created = true;
    savedCard = {
      id: cardId,
      refType: 'question',
      refId: input.question.id,
      subjectId: input.question.subjectId,
      front: draft.frontTitle,
      back: draft.backRule,
      frontTitle: draft.frontTitle,
      backRule: draft.backRule,
      pitfallNote: draft.pitfallNote,
      lawRef: draft.lawRef,
      needsRefactor: false,
      sourceQuestionId: input.question.id,
      tags: draft.tags,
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
    await db.cards.add(savedCard);
  });

  return { card: savedCard, created };
}

/** 解析粘贴的 AI 提炼 JSON 并为原题写入原子化记忆卡。 */
export async function importAtomicCardJsonForQuestion(
  question: Question,
  rawJson: string,
  now = Date.now(),
): Promise<CreateAtomicCardResult> {
  const draft = parseAtomicCardJson(rawJson);
  return createAtomicCardFromQuestion({ question, draft, now });
}

/**
 * 旧卡清洗第一步（干跑预览）：不写入数据库，仅生成原子化卡片预览供用户核对。
 * 若本地仍存在关联原题则优先基于原题提炼；否则直接清洗旧卡正文剥离选项与长案情。
 */
export async function dryRunRefactorLegacyCard(card: Card): Promise<AtomicCardDraft> {
  const qId =
    card.sourceQuestionId ?? (card.refType === 'question' ? card.refId : null);
  const linkedQuestion = qId ? ((await db.questions.get(qId)) ?? null) : null;
  return distillLegacyCardOffline(card, linkedQuestion);
}

/**
 * 旧卡清洗第二步（确认落库）：
 * - 写入前先在 `legacySnapshot` 完整保存旧版原文（若已存在快照则保留最初原件）；
 * - 写入 `frontTitle` / `backRule` / `pitfallNote` / `lawRef`，并将 `needsRefactor` 置为 `false`；
 * - 完整保留原有 SM-2 调度进度（state / dueAt / intervalDays / ease / reps / lapses）。
 */
export async function applyLegacyCardRefactor(
  cardId: string,
  draft: AtomicCardDraft,
  now = Date.now(),
): Promise<Card> {
  const frontTitle = draft.frontTitle.trim().slice(0, 120);
  const backRule = draft.backRule.trim().slice(0, 4000);
  if (!frontTitle || !backRule) {
    throw new Error('原子卡预览缺少正面设问或核心规范，已阻止写入');
  }

  let updated!: Card;
  await writeAtomically(['cards'], async () => {
    const existing = await db.cards.get(cardId);
    if (!existing) throw new Error(`找不到记忆卡：${cardId}`);

    const snapshot = existing.legacySnapshot ?? {
      front: existing.front,
      back: existing.back,
      ...(existing.frontTitle !== undefined ? { frontTitle: existing.frontTitle } : {}),
      ...(existing.backRule !== undefined ? { backRule: existing.backRule } : {}),
      ...(existing.pitfallNote !== undefined ? { pitfallNote: existing.pitfallNote } : {}),
      capturedAt: now,
    };

    updated = {
      ...existing,
      front: frontTitle,
      back: backRule,
      frontTitle,
      backRule,
      pitfallNote: draft.pitfallNote.trim().slice(0, 500) || undefined,
      lawRef: draft.lawRef.trim().slice(0, 200) || '待核实',
      tags: draft.tags.length > 0 ? draft.tags : existing.tags,
      needsRefactor: false,
      legacySnapshot: snapshot,
      updatedAt: now,
    };
    await db.cards.put(updated);
  });

  return updated;
}

/** 单张旧卡一键回退：从 `legacySnapshot` 恢复重构前原文并重新标为 `needsRefactor: true`，保留 SM-2 进度。 */
export async function revertLegacyCardRefactor(
  cardId: string,
  now = Date.now(),
): Promise<Card> {
  let restored!: Card;
  await writeAtomically(['cards'], async () => {
    const existing = await db.cards.get(cardId);
    if (!existing) throw new Error(`找不到记忆卡：${cardId}`);
    if (!existing.legacySnapshot) {
      throw new Error('该卡片没有可回退的旧版原文快照');
    }
    const snap = existing.legacySnapshot;
    restored = {
      ...existing,
      front: snap.front,
      back: snap.back,
      frontTitle: snap.frontTitle,
      backRule: snap.backRule,
      pitfallNote: snap.pitfallNote,
      needsRefactor: true,
      legacySnapshot: undefined,
      updatedAt: now,
    };
    await db.cards.put(restored);
  });

  return restored;
}

export interface UpdateCardContentInput {
  cardId: string;
  front: string;
  back: string;
  cardType?: CardType;
  contrastNote?: string;
  pitfallNote?: string;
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
    const patch: Partial<Card> = {
      front,
      back,
      frontTitle: input.cardType === 'cloze' ? undefined : front.slice(0, 120),
      backRule: back,
      updatedAt: now,
    };
    if (input.cardType !== undefined) patch.cardType = input.cardType;
    if (input.contrastNote !== undefined) {
      patch.contrastNote = input.contrastNote.trim().slice(0, 500);
    }
    if (input.pitfallNote !== undefined) {
      patch.pitfallNote = input.pitfallNote.trim().slice(0, 500);
    }
    if (input.subjectId !== undefined) patch.subjectId = input.subjectId;
    await db.cards.update(input.cardId, patch);
  });
}

/** 批量导入内置 30 组中国现行法高频法定期间/易混数字遮字卡组（按固定 ID 幂等去重，保留已有进度）。 */
export async function importBuiltInClozeCards(
  now = Date.now(),
): Promise<{ created: number; skipped: number; total: number }> {
  const existing = await db.cards.bulkGet(BUILT_IN_CLOZE_PERIOD_SEEDS.map((s) => s.id));
  const existingIds = new Set(existing.filter((c): c is Card => Boolean(c)).map((c) => c.id));

  const toAdd: Card[] = [];
  for (const seed of BUILT_IN_CLOZE_PERIOD_SEEDS) {
    if (existingIds.has(seed.id)) continue;
    toAdd.push({
      id: seed.id,
      refType: 'knowledge',
      refId: seed.id,
      subjectId: seed.subjectId,
      cardType: 'cloze',
      front: seed.clozeText,
      back: seed.ruleNote,
      backRule: seed.ruleNote,
      contrastNote: seed.contrastNote,
      lawSource: seed.lawSource,
      effectiveStatus: seed.effectiveStatus,
      sourceQuestionId: null,
      tags: seed.tags,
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
    });
  }

  if (toAdd.length > 0) {
    await writeAtomically(['cards'], async () => {
      await db.cards.bulkAdd(toAdd);
    });
  }

  return {
    created: toAdd.length,
    skipped: BUILT_IN_CLOZE_PERIOD_SEEDS.length - toAdd.length,
    total: BUILT_IN_CLOZE_PERIOD_SEEDS.length,
  };
}

/** 切换记忆卡「收藏」标签（供快捷键 S 快速标星/取消收藏）。 */
export async function toggleCardFavorite(cardId: string, now = Date.now()): Promise<boolean> {
  let favored = false;
  await writeAtomically(['cards'], async () => {
    const card = await db.cards.get(cardId);
    if (!card) return;
    const tags = card.tags ?? [];
    if (tags.includes('收藏')) {
      favored = false;
      await db.cards.update(cardId, {
        tags: tags.filter((t) => t !== '收藏'),
        updatedAt: now,
      });
    } else {
      favored = true;
      await db.cards.update(cardId, {
        tags: ['收藏', ...tags],
        updatedAt: now,
      });
    }
  });
  return favored;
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

function inferSubjectFromLawName(lawName: string): SubjectCode | null {
  if (/民法/.test(lawName)) return 'civil-law';
  if (/刑事诉讼/.test(lawName)) return 'criminal-procedure';
  if (/刑法/.test(lawName)) return 'criminal-law';
  if (/民事诉讼/.test(lawName)) return 'civil-procedure';
  if (/行政/.test(lawName)) return 'administrative-law';
  if (/宪法/.test(lawName)) return 'constitutional-law';
  return null;
}

/** 将一条法典条文一键存入 SM-2 记忆卡（同条文幂等去重）。 */
export async function createCardFromStatute(
  statute: Statute,
  now = Date.now(),
): Promise<{ card: Card; created: boolean }> {
  const cardId = `cd_st_${statute.id}`;
  const shortLaw = statute.lawName.replace(/^中华人民共和国/, '').trim();
  const title = statute.heading
    ? `《${shortLaw}》${statute.articleNo}（${statute.heading}）的核心规定是什么？`.slice(0, 50)
    : `《${shortLaw}》${statute.articleNo}的核心内容是什么？`.slice(0, 50);
  const body = `【《${shortLaw}》${statute.articleNo}】\n${statute.paragraphs.join('\n')}`.slice(0, 4000);
  const pitfall =
    statute.issues.length > 0
      ? `高频关联考点：${statute.issues.slice(0, 3).join('、')}，注意条文中的限定词（应当/可以/除外）。`
      : '背诵时重点区分「应当 / 可以」「不得 / 除外」等刚性限定词。';

  let saved!: Card;
  let created = false;
  await writeAtomically(['cards'], async () => {
    const existing = await db.cards.get(cardId);
    if (existing) {
      saved = existing;
      return;
    }
    created = true;
    saved = {
      id: cardId,
      refType: 'knowledge',
      refId: statute.id,
      subjectId: inferSubjectFromLawName(shortLaw),
      front: title,
      back: body,
      frontTitle: title,
      backRule: body,
      pitfallNote: pitfall.slice(0, 500),
      sourceQuestionId: null,
      tags: [shortLaw, ...statute.issues.slice(0, 2)].slice(0, 4),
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
    await db.cards.add(saved);
  });

  return { card: saved, created };
}

/** 将一条指导案例裁判要旨一键存入 SM-2 记忆卡（同案例幂等去重）。 */
export async function createCardFromCase(
  entry: CaseEntry,
  now = Date.now(),
): Promise<{ card: Card; created: boolean }> {
  const cardId = `cd_case_${entry.id}`;
  const issueHint = entry.issues[0] ?? '裁判规则';
  const title = `【指导案例】${entry.title}确立了什么裁判规则？`.slice(0, 50);
  const body = `【${entry.caseNo || `${entry.year}年案例`} · ${issueHint}】\n${entry.holding}`.slice(0, 4000);
  const pitfall = entry.court ? `审理法院：${entry.court}；作答案例题时可直接援引该裁判要旨。` : '';

  let saved!: Card;
  let created = false;
  await writeAtomically(['cards'], async () => {
    const existing = await db.cards.get(cardId);
    if (existing) {
      saved = existing;
      return;
    }
    created = true;
    saved = {
      id: cardId,
      refType: 'knowledge',
      refId: entry.id,
      subjectId: inferSubjectFromLawName(entry.issues.join(' ')),
      front: title,
      back: body,
      frontTitle: title,
      backRule: body,
      pitfallNote: pitfall || undefined,
      sourceQuestionId: null,
      tags: ['指导案例', ...entry.issues.slice(0, 2)].slice(0, 4),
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
    await db.cards.add(saved);
  });

  return { card: saved, created };
}

export interface UpsertStandardCardsResult {
  created: number;
  updated: number;
  skippedNoSeed: number;
  cardIds: string[];
}

function mapStandardEffectiveStatus(
  status: KnowledgeStandard['effectiveStatus'],
): '现行有效' | '待人工核对' {
  return status === 'in_force' ? '现行有效' : '待人工核对';
}

/**
 * 从知识标准卡幂等派生 SM-2 闪卡（支持单卡或标准卡数组）：
 * - 含 `flashcardSeed.frontTitle` → 写入 `cd_std_<standard.id>`（`cardType: 'standard'`）；
 * - 含 `flashcardSeed.clozeFront` → 独立写入 `cd_std_cloze_<standard.id>`（`cardType: 'cloze'`）；
 * - 若目标 ID 已存在于 `db.cards`，仅刷新内容字段，完整保留全部 SM-2 调度与历史字段
 *   （`state`、`dueAt`、`intervalDays`、`ease`、`reps`、`lapses`、`lastReviewedAt`、`suspendedReason`、`createdAt`）。
 */
export async function upsertCardsFromStandard(
  input: KnowledgeStandard | readonly KnowledgeStandard[],
  options: { now?: number; instance?: LawMateDB } = {},
): Promise<UpsertStandardCardsResult> {
  const standards = Array.isArray(input) ? input : [input];
  const instance = options.instance ?? db;
  const now = options.now ?? Date.now();

  let created = 0;
  let updated = 0;
  let skippedNoSeed = 0;
  const cardIds: string[] = [];

  await writeAtomically(
    ['cards'],
    async () => {
      for (const std of standards) {
        const seed = std.flashcardSeed;
        if (!seed || (!seed.frontTitle.trim() && !seed.clozeFront?.trim())) {
          skippedNoSeed += 1;
          continue;
        }

        const effectiveStatus = mapStandardEffectiveStatus(std.effectiveStatus);
        const lawRef = (seed.lawRef || std.statutoryBasis || '待核实').trim().slice(0, 200);
        const lawSource = (std.statutoryBasis || seed.lawRef || '').trim().slice(0, 200);
        const tags = Array.from(new Set([std.topic, ...std.tags])).slice(0, 6);

        // 1) 标准原子卡
        if (seed.frontTitle.trim()) {
          const id = standardCardId(std.id);
          const front = seed.frontTitle.trim().slice(0, 500);
          const back = seed.backRule.trim().slice(0, 4000);
          const existing = await instance.cards.get(id);

          if (existing) {
            await instance.cards.put({
              ...existing,
              refType: 'standard',
              refId: std.id,
              subjectId: std.subjectId,
              front,
              back,
              frontTitle: front.slice(0, 120),
              backRule: back,
              pitfallNote: seed.pitfallNote.trim().slice(0, 500) || undefined,
              cardType: 'standard',
              needsRefactor: false,
              lawRef,
              lawSource: lawSource || undefined,
              effectiveStatus,
              sourceQuestionId: null,
              tags,
              updatedAt: now,
            });
            updated += 1;
          } else {
            await instance.cards.put({
              id,
              refType: 'standard',
              refId: std.id,
              subjectId: std.subjectId,
              front,
              back,
              frontTitle: front.slice(0, 120),
              backRule: back,
              pitfallNote: seed.pitfallNote.trim().slice(0, 500) || undefined,
              cardType: 'standard',
              needsRefactor: false,
              lawRef,
              lawSource: lawSource || undefined,
              effectiveStatus,
              sourceQuestionId: null,
              tags,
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
            });
            created += 1;
          }
          cardIds.push(id);
        }

        // 2) 遮字挖空卡（与标准原子卡独立 ID，互不覆盖）
        if (seed.clozeFront && seed.clozeFront.trim()) {
          const clozeId = standardClozeCardId(std.id);
          const clozeFront = seed.clozeFront.trim().slice(0, 500);
          const back = seed.backRule.trim().slice(0, 4000);
          const existing = await instance.cards.get(clozeId);

          if (existing) {
            await instance.cards.put({
              ...existing,
              refType: 'standard',
              refId: std.id,
              subjectId: std.subjectId,
              front: clozeFront,
              back,
              backRule: back,
              pitfallNote: seed.pitfallNote.trim().slice(0, 500) || undefined,
              cardType: 'cloze',
              contrastNote: seed.contrastNote?.trim().slice(0, 500) || undefined,
              needsRefactor: false,
              lawRef,
              lawSource: lawSource || undefined,
              effectiveStatus,
              sourceQuestionId: null,
              tags,
              updatedAt: now,
            });
            updated += 1;
          } else {
            await instance.cards.put({
              id: clozeId,
              refType: 'standard',
              refId: std.id,
              subjectId: std.subjectId,
              front: clozeFront,
              back,
              backRule: back,
              pitfallNote: seed.pitfallNote.trim().slice(0, 500) || undefined,
              cardType: 'cloze',
              contrastNote: seed.contrastNote?.trim().slice(0, 500) || undefined,
              needsRefactor: false,
              lawRef,
              lawSource: lawSource || undefined,
              effectiveStatus,
              sourceQuestionId: null,
              tags,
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
            });
            created += 1;
          }
          cardIds.push(clozeId);
        }
      }
    },
    instance,
  );

  return { created, updated, skippedNoSeed, cardIds };
}

/** 按 `packId` 批量派生某标准包下全部活跃标准卡对应的 SM-2 闪卡。 */
export async function upsertCardsFromStandardPack(
  packId: string,
  options: { now?: number; instance?: LawMateDB } = {},
): Promise<UpsertStandardCardsResult> {
  const instance = options.instance ?? db;
  const rows = (await instance.knowledge_standards.where('packId').equals(packId).toArray()).filter(
    (s) => s.status === 'active',
  );
  return upsertCardsFromStandard(rows, options);
}
