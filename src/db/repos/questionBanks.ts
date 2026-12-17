/**
 * 本地题库（question_banks）仓库：查询统计、重命名与级联删除事务。
 *
 * 所有跨表写入一律经 writeAtomically()，保证 question_banks、questions、
 * wrongItems、cards、reviewLogs 状态一致，失败自动回滚。
 */
import { db, writeAtomically, type LawMateDB } from '@/db/db';
import {
  LEGACY_DEFAULT_BANK_ID,
  LEGACY_DEFAULT_BANK_NAME,
  type Card,
  type Question,
  type QuestionBankRecord,
} from '@/schemas';
import { SUBJECT_LABELS } from '@shared/constants';

export interface QuestionBankSummary extends QuestionBankRecord {
  /** 当前仍存在于 questions 表中的实际有效题目数（排除 retired） */
  actualCount: number;
  /** 至少作答过一次的题目数 */
  attemptedCount: number;
  /** 关联到该题库题目的 SM-2 记忆卡数量 */
  linkedCardCount: number;
}

export type CascadeCardPolicy = 'delete' | 'unlink';

export interface DeleteBankResult {
  bankId: string;
  deletedQuestions: number;
  deletedWrongItems: number;
  affectedCards: number;
  cardPolicy: CascadeCardPolicy;
}

export function resolveQuestionBankId(q: Pick<Question, 'bankId'>): string {
  return q.bankId && q.bankId.trim().length > 0 ? q.bankId : LEGACY_DEFAULT_BANK_ID;
}

export function deriveBankName(fileName: string | undefined, reportTitle: string): string {
  const cleanedFile = (fileName ?? '').trim().replace(/\.json$/i, '').trim();
  if (cleanedFile && cleanedFile !== '粘贴的 JSON') {
    return cleanedFile.slice(0, 120);
  }
  const cleanedTitle = reportTitle.trim();
  if (cleanedTitle) return cleanedTitle.slice(0, 120);
  return '未命名题库';
}

export function deriveBankCategory(questions: readonly Pick<Question, 'subjectId'>[]): string {
  const subjects = new Set(questions.map((q) => q.subjectId).filter(Boolean));
  if (subjects.size === 1) {
    const only = [...subjects][0]!;
    return SUBJECT_LABELS[only] ?? only;
  }
  return '综合';
}

export function getCardLinkedQuestionId(card: Pick<Card, 'sourceQuestionId' | 'refType' | 'refId'>): string | null {
  if (card.sourceQuestionId) return card.sourceQuestionId;
  if (card.refType === 'question' && card.refId) return card.refId;
  return null;
}

/**
 * 按 importedAt 倒序列出全部本地题库及其刷题进度与关联记忆卡数。
 * 若库中存在未登记在 question_banks 中的旧题（如测试数据或手动恢复），会自动补齐展示项。
 */
export async function listQuestionBanksWithStats(
  instance: LawMateDB = db,
): Promise<QuestionBankSummary[]> {
  const [banks, questions, cards] = await Promise.all([
    instance.question_banks.toArray(),
    instance.questions.toArray(),
    instance.cards.toArray(),
  ]);

  const activeQuestions = questions.filter((q) => q.status !== 'retired');
  const qByBank = new Map<string, Question[]>();
  const qIdToBank = new Map<string, string>();

  for (const q of activeQuestions) {
    const bId = resolveQuestionBankId(q);
    qIdToBank.set(q.id, bId);
    const list = qByBank.get(bId);
    if (list) list.push(q);
    else qByBank.set(bId, [q]);
  }

  const cardCountByBank = new Map<string, number>();
  for (const c of cards) {
    const qId = getCardLinkedQuestionId(c);
    if (!qId) continue;
    const bId = qIdToBank.get(qId);
    if (!bId) continue;
    cardCountByBank.set(bId, (cardCountByBank.get(bId) ?? 0) + 1);
  }

  const bankMap = new Map<string, QuestionBankRecord>();
  for (const b of banks) {
    bankMap.set(b.id, b);
  }

  // 兜底：存在存量题目但尚未创建 legacy_default 记录时，仍可在管理面板看到
  for (const [bId, qs] of qByBank.entries()) {
    if (!bankMap.has(bId) && qs.length > 0) {
      bankMap.set(bId, {
        id: bId,
        name: bId === LEGACY_DEFAULT_BANK_ID ? LEGACY_DEFAULT_BANK_NAME : bId,
        importedAt: Math.min(...qs.map((q) => q.createdAt)),
        questionCount: qs.length,
        category: deriveBankCategory(qs),
        isLegacy: bId === LEGACY_DEFAULT_BANK_ID,
      });
    }
  }

  const summaries: QuestionBankSummary[] = [];
  for (const b of bankMap.values()) {
    const qs = qByBank.get(b.id) ?? [];
    // 若历史默认题库里本身一题都没有，就不占据界面列表
    if (b.id === LEGACY_DEFAULT_BANK_ID && qs.length === 0) continue;
    const attemptedCount = qs.filter((q) => Math.max(q.attemptCount ?? 0, q.stats.attempts) > 0).length;
    summaries.push({
      ...b,
      isLegacy: b.isLegacy ?? b.id === LEGACY_DEFAULT_BANK_ID,
      questionCount: qs.length,
      actualCount: qs.length,
      attemptedCount,
      linkedCardCount: cardCountByBank.get(b.id) ?? 0,
    });
  }

  return summaries.sort((a, b) => b.importedAt - a.importedAt);
}

/** 按题库名称查找已存在记录（去首尾空格后精确匹配），用于导入前同名冲突提示。 */
export async function findQuestionBankByName(
  name: string,
  instance: LawMateDB = db,
): Promise<QuestionBankRecord | null> {
  const target = name.trim();
  if (!target) return null;
  const banks = await instance.question_banks.toArray();
  return banks.find((b) => b.name.trim() === target) ?? null;
}

/** 重命名本地题库。 */
export async function renameQuestionBank(
  bankId: string,
  newName: string,
  instance: LawMateDB = db,
): Promise<void> {
  const trimmed = newName.trim().slice(0, 120);
  if (!trimmed) throw new Error('题库名称不能为空');
  await writeAtomically(
    ['question_banks'],
    async () => {
      const existing = await instance.question_banks.get(bankId);
      if (existing) {
        await instance.question_banks.update(bankId, { name: trimmed });
      } else {
        await instance.question_banks.put({
          id: bankId,
          name: trimmed,
          importedAt: Date.now(),
          questionCount: 0,
          category: '综合',
        });
      }
    },
    instance,
  );
}

/**
 * 级联删除题库事务：
 * 1. 删除 `question_banks` 记录；
 * 2. 同步删除 `questions` 中所有匹配该 `bankId` 的题目（以及对应的 `wrongItems`）；
 * 3. 按用户选择的 `cardPolicy` 处理关联 SM-2 记忆卡：
 *    - `'delete'`：同步删除关联卡片及其复习日志；
 *    - `'unlink'`：保留记忆卡，将 `sourceQuestionId` 置 null 并把 `refType` 转为 `'knowledge'`，解除原题关联。
 */
export async function deleteQuestionBankCascade(
  bankId: string,
  cardPolicy: CascadeCardPolicy = 'unlink',
  instance: LawMateDB = db,
): Promise<DeleteBankResult> {
  let deletedQuestions = 0;
  let deletedWrongItems = 0;
  let affectedCards = 0;
  const now = Date.now();

  await writeAtomically(
    ['question_banks', 'questions', 'wrongItems', 'cards', 'reviewLogs'],
    async () => {
      const allQuestions = await instance.questions.toArray();
      const targetQuestions = allQuestions.filter((q) => resolveQuestionBankId(q) === bankId);
      const qIds = targetQuestions.map((q) => q.id);
      const qIdSet = new Set(qIds);

      await instance.question_banks.delete(bankId);

      if (qIds.length > 0) {
        await instance.questions.bulkDelete(qIds);
        deletedQuestions = qIds.length;

        const wrongRows = await instance.wrongItems.toArray();
        const wrongIds = wrongRows
          .filter((w) => qIdSet.has(w.questionId))
          .map((w) => w.id);
        if (wrongIds.length > 0) {
          await instance.wrongItems.bulkDelete(wrongIds);
          deletedWrongItems = wrongIds.length;
        }
      }

      if (qIdSet.size > 0) {
        const allCards = await instance.cards.toArray();
        const linkedCards = allCards.filter((c) => {
          const linkedQId = getCardLinkedQuestionId(c);
          return linkedQId !== null && qIdSet.has(linkedQId);
        });
        affectedCards = linkedCards.length;

        if (linkedCards.length > 0) {
          if (cardPolicy === 'delete') {
            const cardIds = linkedCards.map((c) => c.id);
            for (const cid of cardIds) {
              await instance.reviewLogs.where('cardId').equals(cid).delete();
            }
            await instance.cards.bulkDelete(cardIds);
          } else {
            for (const c of linkedCards) {
              await instance.cards.update(c.id, {
                sourceQuestionId: null,
                refType: 'knowledge',
                refId: c.id,
                updatedAt: now,
              });
            }
          }
        }
      }
    },
    instance,
  );

  return {
    bankId,
    deletedQuestions,
    deletedWrongItems,
    affectedCards,
    cardPolicy,
  };
}
