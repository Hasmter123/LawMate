import { db, writeAtomically } from '@/db/db';
import { emptyVerdicts, scoreRubric, type RubricScoreResult } from '@/domain/rubric';
import { buildSubjectiveCards } from '@/domain/subjectiveCards';
import type { Card, Question, Source } from '@/schemas';

export interface CreateSubjectiveCardsResult {
  created: number;
  skipped: number;
  cards: Card[];
  message: string;
}

/**
 * 幂等写入主观题三段论记忆卡：按「题目 ID + 段落标识」（确定性卡片 id）去重，
 * 避免同一道主观题的同一缺失段落被重复生成多张卡片。
 */
export async function createSubjectiveCards(params: {
  question: Question;
  scoreResult: RubricScoreResult;
  sources?: readonly Source[];
  now?: number;
}): Promise<CreateSubjectiveCardsResult> {
  const candidates = buildSubjectiveCards({
    question: params.question,
    scoreResult: params.scoreResult,
    sources: params.sources,
    now: params.now ?? Date.now(),
  });

  if (candidates.length === 0) {
    return {
      created: 0,
      skipped: 0,
      cards: [],
      message: '已生成 0 张（跳过 0 张已存在）',
    };
  }

  const existing = await db.cards.bulkGet(candidates.map((c) => c.id));
  const toCreate: Card[] = [];
  let skipped = 0;

  candidates.forEach((card, idx) => {
    if (existing[idx] !== undefined) {
      skipped += 1;
    } else {
      toCreate.push(card);
    }
  });

  if (toCreate.length > 0) {
    await writeAtomically(['cards'], async () => {
      await db.cards.bulkAdd(toCreate);
    });
  }

  const created = toCreate.length;
  return {
    created,
    skipped,
    cards: toCreate,
    message: `已生成 ${created} 张（跳过 ${skipped} 张已存在）`,
  };
}

/**
 * 供错题本调用：读取该主观题最近一次作答的三段论自评记录并精准生成缺失段落记忆卡。
 */
export async function createSubjectiveCardsFromLatestAttempt(
  question: Question,
  now = Date.now(),
): Promise<CreateSubjectiveCardsResult> {
  if (!question.rubric) {
    return {
      created: 0,
      skipped: 0,
      cards: [],
      message: '已生成 0 张（跳过 0 张已存在）',
    };
  }

  const [attempts, rawSources] = await Promise.all([
    db.attempts.where('questionId').equals(question.id).toArray(),
    question.sourceIds.length > 0
      ? db.sources.bulkGet(question.sourceIds)
      : Promise.resolve([] as (Source | undefined)[]),
  ]);

  const latestWithVerdicts = [...attempts]
    .sort((a, b) => b.createdAt - a.createdAt)
    .find((a) => a.rubricVerdicts.length > 0);

  const verdicts = latestWithVerdicts?.rubricVerdicts ?? emptyVerdicts(question.rubric);
  const scoreResult = scoreRubric(question.rubric, verdicts);
  const sources: Source[] = rawSources.filter((s): s is Source => s !== undefined);

  return createSubjectiveCards({
    question,
    scoreResult,
    sources,
    now,
  });
}
