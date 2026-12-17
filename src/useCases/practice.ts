/**
 * 练习编排：开会话 → 逐题作答 → 交卷。
 *
 * 关键决策：作答即落库（不攒到交卷）。
 * 理由：① 刷新/崩溃后可续答；② 考试模式只是"不显示反馈"，判分本来就是确定性的，
 * 没有理由拖到交卷才算。交卷只做汇总与状态收尾。
 */
import type {
  Attempt,
  Question,
  ReviewRating,
  RubricVerdict,
  ScoringPolicy,
  Session,
  QuestionType,
  SessionMode,
  SubjectCode,
  SubjectiveRubric,
} from '@/schemas';
import { db, writeAtomically } from '@/db/db';
import { resolveQuestionBankId } from '@/db/repos/questionBanks';
import { pickQuestions, type SelectionFilter } from '@/domain/selection';
import { grade, summarize, type GradeResult, type GradeSummary } from '@/domain/scoring';
import { scoreRubric, type RubricScoreResult } from '@/domain/rubric';
import { isRubricScored } from '@/domain/questionKind';
import { contentHash } from '@/domain/questionHash';
import { distillAtomicCardOffline } from '@/domain/atomicCard';
import { getSettings } from '@/db/repos/settings';

export interface StartSessionInput {
  mode: SessionMode;
  subjectId?: SubjectCode;
  chapterId?: string;
  /** 题型筛选。不设 = 不限（旧行为）；组卷面板选「法条背诵」时就传 subjective。 */
  type?: QuestionType;
  /** 限定本地题库范围（空或不传 = 全部题库）。 */
  bankIds?: string[];
  /** 仅练未刷新题（attemptCount === 0）。 */
  unattemptedOnly?: boolean;
  /** 是否打乱客观题选项顺序（错题重刷默认开启，防背答案位置）。 */
  shuffleOptions?: boolean;
  count: number;
  policy: ScoringPolicy;
  instantFeedback: boolean;
  includeDisputed?: boolean;
  /**
   * 显式指定题目（如「重练本组错题」或「错题重刷」）。给了就不再按筛选条件抽题，
   * 顺序按传入顺序保留：错题的先后往往就是学生想复习的顺序。
   */
  questionIds?: string[];
}

export interface StartSessionResult {
  session: Session;
  shortfall: number;
  available: number;
}

function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export async function startSession(input: StartSessionInput): Promise<StartSessionResult> {
  const pool = await db.questions.toArray();
  const filter: SelectionFilter = {
    ...(input.subjectId ? { subjectId: input.subjectId } : {}),
    ...(input.chapterId ? { chapterId: input.chapterId } : {}),
    ...(input.type ? { type: input.type } : {}),
    ...(input.bankIds && input.bankIds.length > 0 ? { bankIds: input.bankIds } : {}),
    ...(input.unattemptedOnly ? { unattemptedOnly: true } : {}),
    ...(input.includeDisputed === undefined ? {} : { includeDisputed: input.includeDisputed }),
  };

  const { picked, shortfall, available } = input.questionIds
    ? (() => {
        const byId = new Map(pool.map((q) => [q.id, q]));
        const pickedList = input.questionIds
          .map((id) => byId.get(id))
          .filter((q): q is (typeof pool)[number] => Boolean(q) && q!.status !== 'retired');
        return { picked: pickedList, shortfall: 0, available: pool.length };
      })()
    : pickQuestions(pool, filter, input.count);
  if (picked.length === 0) {
    throw new Error('没有符合条件的题目。请先导入题库并完成审核（题库 → 待审核 → 标记为已核对）。');
  }

  const now = Date.now();
  const session: Session = {
    id: newId('ses'),
    mode: input.mode,
    subjectId: input.subjectId ?? null,
    questionIds: picked.map((q) => q.id),
    scoringPolicy: input.policy,
    config: {
      shuffleQuestions: false,
      shuffleOptions: input.shuffleOptions ?? input.mode === 'wrongbook',
      instantFeedback: input.instantFeedback,
      timeLimitSec: null,
    },
    stats: { answered: 0, correct: 0, wrong: 0, skipped: 0 },
    startedAt: now,
    finishedAt: null,
    createdAt: now,
    updatedAt: now,
  };

  await writeAtomically(['sessions'], async () => {
    await db.sessions.add(session);
  });

  return { session, shortfall, available };
}

export interface AnswerInput {
  sessionId: string;
  questionId: string;
  selectedKeys?: string[];
  /** 主观题三段论采分点自评记录。客观题忽略。 */
  rubricVerdicts?: RubricVerdict[];
  /** 用户主动勾选「不确定（蒙题）」：即使答对也会入错题重刷池并生成 SM-2 记忆卡。 */
  uncertain?: boolean;
  elapsedMs?: number;
}

export interface AnswerResult {
  grade: GradeResult;
  attempt: Attempt;
  rubricResult?: RubricScoreResult;
}

/**
 * 记录一道题的作答。
 * attempt id 由 session+question 派生 → 重复作答是"覆盖"而不是新增，
 * 因此刷新续答、改答案都不会产生重复记录。
 */
export async function recordAnswer(input: AnswerInput): Promise<AnswerResult> {
  const session = await db.sessions.get(input.sessionId);
  if (!session) throw new Error(`会话不存在：${input.sessionId}`);
  if (session.finishedAt !== null) throw new Error('该会话已交卷，不能继续作答');

  const question = await db.questions.get(input.questionId);
  if (!question) throw new Error(`题目不存在：${input.questionId}`);

  let result: GradeResult;
  let rubricResult: RubricScoreResult | undefined;
  let rubricVerdictsToStore: RubricVerdict[] = [];

  if (isRubricScored(question.type)) {
    // 判分语义硬约束（务必写成代码注释，并有测试守着）：
    // 1. 用户点「跳过 / 未作答」=> 传空数组 []，scoreRubric 返回 unanswered，不进错题集；
    // 2. 用户提交作答后进入自评、若一个点都没命中 => 使用 emptyVerdicts(rubric)，返回 wrong 并写入错题集；
    // 3. 两者不得混用，也不得用 emptyVerdicts 代表 "跳过"。
    // 4. 不落库作答原文（本轮明确不做存档，不改 schema）。
    const verdicts = input.rubricVerdicts ?? [];
    if (!question.rubric) {
      rubricResult = scoreRubric({ maxScore: 0, points: [] } as unknown as SubjectiveRubric, []);
    } else {
      rubricResult = scoreRubric(question.rubric, verdicts);
    }

    rubricVerdictsToStore = [...verdicts];

    result = {
      verdict: rubricResult.verdict,
      scoreAwarded: rubricResult.scoreAwarded,
      isCorrect: rubricResult.verdict === 'correct',
      reason:
        rubricResult.dataError ??
        (rubricResult.verdict === 'correct'
          ? '回答正确'
          : rubricResult.verdict === 'partial'
            ? '部分正确'
            : rubricResult.verdict === 'wrong'
              ? '回答错误'
              : '未作答'),
      correctKeys: [],
      selectedKeys: [],
      dataError: rubricResult.dataError,
    };
  } else {
    result = grade(question, input.selectedKeys ?? [], session.scoringPolicy);
  }

  const attemptId = `a_${input.sessionId}_${input.questionId}`;
  const now = Date.now();
  const settings = await getSettings();
  const threshold = settings.masteryConsecutiveCorrect;
  const uncertain = Boolean(input.uncertain);

  let attempt!: Attempt;

  await writeAtomically(
    ['attempts', 'questions', 'wrongItems', 'sessions', 'cards'],
    async () => {
      const prev = await db.attempts.get(attemptId);
      attempt = {
        id: attemptId,
        sessionId: input.sessionId,
        questionId: input.questionId,
        questionVersionHash: contentHash(question),
        selectedKeys: result.selectedKeys,
        verdict: result.verdict,
        isCorrect: result.isCorrect,
        scoreAwarded: result.scoreAwarded,
        elapsedMs: input.elapsedMs ?? 0,
        answerChanges: prev ? prev.answerChanges + 1 : 0,
        errorTags: [],
        confidence: uncertain ? 1 : null,
        // 客观题为空数组；主观题由 rubricVerdicts 填入
        rubricVerdicts: rubricVerdictsToStore,
        createdAt: prev?.createdAt ?? now,
      };
      await db.attempts.put(attempt);

      // 题目统计：只有真正判过的题（不含 invalid）才更新，避免坏题污染统计。
      if (result.verdict !== 'invalid') {
        const isCorrect = result.verdict === 'correct';
        const nextAttempts = question.stats.attempts + 1;
        const prevConsecutive = question.consecutiveCorrect ?? 0;
        const nextConsecutive = isCorrect && !uncertain ? prevConsecutive + 1 : 0;
        await db.questions.update(question.id, {
          stats: {
            attempts: nextAttempts,
            correct: question.stats.correct + (isCorrect ? 1 : 0),
            lastAnsweredAt: now,
          },
          attemptCount: nextAttempts,
          consecutiveCorrect: nextConsecutive,
          isUncertain: uncertain,
          lastAttemptAt: now,
        });
      }

      await updateWrongItem(question, result, now, threshold, uncertain);

      // 错题自动提炼制卡；若用户主动标记「不确定（蒙题）」，即使答对也触发生成 SM-2 记忆卡（同题幂等）
      const shouldCreateCard =
        !isRubricScored(question.type) &&
        ((settings.autoCreateCardOnWrong &&
          (result.verdict === 'wrong' || result.verdict === 'partial')) ||
          (uncertain && result.verdict !== 'unanswered' && result.verdict !== 'invalid'));

      if (shouldCreateCard) {
        const cardId = `cd_q_${question.id}`;
        const existingCard = await db.cards.get(cardId);
        if (!existingCard) {
          const draft = distillAtomicCardOffline(question, result.selectedKeys);
          await db.cards.add({
            id: cardId,
            refType: 'question',
            refId: question.id,
            subjectId: question.subjectId,
            front: draft.frontTitle,
            back: draft.backRule,
            frontTitle: draft.frontTitle,
            backRule: draft.backRule,
            pitfallNote: uncertain && result.verdict === 'correct'
              ? `【蒙对标记】${draft.pitfallNote}`.slice(0, 500)
              : draft.pitfallNote,
            sourceQuestionId: question.id,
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
          });
        }
      }
    },
  );

  return { grade: result, attempt, rubricResult };
}

/**
 * 错题本维护：同一题只保留一条记录。
 * 连续答对达到阈值置 mastered（保留历史，不删除——删除会丢掉"我曾经错过"的事实）。
 */
async function updateWrongItem(
  question: Question,
  result: GradeResult,
  now: number,
  masteryThreshold: number,
  uncertain = false,
): Promise<void> {
  const id = `wi_${question.id}`;
  const existing = await db.wrongItems.get(id);

  if (result.verdict === 'invalid' || result.verdict === 'unanswered') {
    return;
  }

  // 用户标记「不确定（蒙题）」时，即使答对也纳入错题重刷池（不递增连续答对）
  if (result.verdict === 'correct' && !uncertain) {
    if (!existing) return;
    const consecutive = existing.consecutiveCorrect + 1;
    await db.wrongItems.put({
      ...existing,
      consecutiveCorrect: consecutive,
      status: consecutive >= masteryThreshold ? 'mastered' : existing.status,
    });
    return;
  }

  // wrong / partial / uncertain(蒙对)
  if (existing) {
    await db.wrongItems.put({
      ...existing,
      wrongCount: result.verdict === 'correct' ? existing.wrongCount : existing.wrongCount + 1,
      consecutiveCorrect: 0,
      lastWrongAt: now,
      status: 'open',
      knowledgeIds: question.knowledgeIds,
      note:
        uncertain && !existing.note
          ? '标记为不确定（蒙题），需二次巩固'
          : existing.note,
    });
  } else {
    await db.wrongItems.put({
      id,
      questionId: question.id,
      subjectId: question.subjectId,
      knowledgeIds: question.knowledgeIds,
      wrongCount: 1,
      consecutiveCorrect: 0,
      firstWrongAt: now,
      lastWrongAt: now,
      status: 'open',
      note: uncertain ? '标记为不确定（蒙题），需二次巩固' : '',
    });
  }
}

/** 作答后追记「不确定（蒙题）」：把已答对的蒙题补录进错题重刷池并生成 SM-2 记忆卡。 */
export async function markAttemptUncertain(
  sessionId: string,
  questionId: string,
  now = Date.now(),
): Promise<{ cardCreated: boolean }> {
  const attemptId = `a_${sessionId}_${questionId}`;
  const question = await db.questions.get(questionId);
  if (!question) throw new Error(`题目不存在：${questionId}`);

  let cardCreated = false;
  await writeAtomically(['attempts', 'wrongItems', 'cards'], async () => {
    const existingAttempt = await db.attempts.get(attemptId);
    if (existingAttempt) {
      await db.attempts.update(attemptId, { confidence: 1 });
    }

    const wiId = `wi_${question.id}`;
    const existingWi = await db.wrongItems.get(wiId);
    if (existingWi) {
      await db.wrongItems.put({
        ...existingWi,
        consecutiveCorrect: 0,
        lastWrongAt: now,
        status: 'open',
        note: existingWi.note || '标记为不确定（蒙题），需二次巩固',
      });
    } else {
      await db.wrongItems.put({
        id: wiId,
        questionId: question.id,
        subjectId: question.subjectId,
        knowledgeIds: question.knowledgeIds,
        wrongCount: 1,
        consecutiveCorrect: 0,
        firstWrongAt: now,
        lastWrongAt: now,
        status: 'open',
        note: '标记为不确定（蒙题），需二次巩固',
      });
    }

    if (!isRubricScored(question.type)) {
      const cardId = `cd_q_${question.id}`;
      const existingCard = await db.cards.get(cardId);
      if (!existingCard) {
        const draft = distillAtomicCardOffline(question, existingAttempt?.selectedKeys ?? []);
        await db.cards.add({
          id: cardId,
          refType: 'question',
          refId: question.id,
          subjectId: question.subjectId,
          front: draft.frontTitle,
          back: draft.backRule,
          frontTitle: draft.frontTitle,
          backRule: draft.backRule,
          pitfallNote: `【蒙对标记】${draft.pitfallNote}`.slice(0, 500),
          sourceQuestionId: question.id,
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
        });
        cardCreated = true;
      }
    }
  });

  return { cardCreated };
}

export interface SessionDetail {
  session: Session;
  questions: Question[];
  attempts: Attempt[];
}

export async function getSessionDetail(sessionId: string): Promise<SessionDetail> {
  const session = await db.sessions.get(sessionId);
  if (!session) throw new Error(`会话不存在：${sessionId}`);
  const [questions, attempts] = await Promise.all([
    db.questions.bulkGet(session.questionIds),
    db.attempts.where('sessionId').equals(sessionId).toArray(),
  ]);
  return {
    session,
    questions: questions.filter((q): q is Question => q !== undefined),
    attempts,
  };
}

export interface FinishResult {
  session: Session;
  summary: GradeSummary;
}

/** 交卷：汇总统计并标记结束。已结束的会话重复调用是幂等的。 */
export async function finishSession(sessionId: string): Promise<FinishResult> {
  const detail = await getSessionDetail(sessionId);
  const results = detail.attempts.map((a) => ({ verdict: a.verdict, scoreAwarded: a.scoreAwarded }));
  const summary = summarize(results);
  const answeredIds = new Set(detail.attempts.map((a) => a.questionId));
  const skipped = detail.session.questionIds.filter((id) => !answeredIds.has(id)).length;

  const now = Date.now();
  const session: Session = {
    ...detail.session,
    stats: {
      answered: detail.attempts.length,
      correct: summary.correct,
      wrong: summary.wrong,
      skipped,
    },
    finishedAt: detail.session.finishedAt ?? now,
    updatedAt: now,
  };

  await writeAtomically(['sessions'], async () => {
    await db.sessions.put(session);
  });

  return { session, summary };
}

export interface WrongbookFilter {
  subjectId?: SubjectCode;
  bankId?: string;
}

/**
 * 启动「错题重刷」独立模式：按最近出错时间倒序抽取活跃错题，并开启选项乱序防背答案。
 * 支持按科目（subjectId）与本地题库（bankId）组合过滤；兼容旧调用方直接传 SubjectCode 字符串。
 */
export async function startWrongbookSession(
  policy: ScoringPolicy,
  filter?: SubjectCode | WrongbookFilter,
): Promise<StartSessionResult> {
  const normalized: WrongbookFilter =
    typeof filter === 'string' ? { subjectId: filter } : (filter ?? {});

  const wrongRows = await db.wrongItems
    .filter((w) => w.status === 'open' && (!normalized.subjectId || w.subjectId === normalized.subjectId))
    .toArray();
  wrongRows.sort((a, b) => b.lastWrongAt - a.lastWrongAt);

  let questionIds = wrongRows.map((w) => w.questionId);
  if (normalized.bankId && questionIds.length > 0) {
    const qs = await db.questions.bulkGet(questionIds);
    const matchedIds = new Set(
      qs
        .filter((q): q is Question => q !== undefined && q.status !== 'retired')
        .filter((q) => resolveQuestionBankId(q) === normalized.bankId)
        .map((q) => q.id),
    );
    questionIds = questionIds.filter((id) => matchedIds.has(id));
  }

  if (questionIds.length === 0) {
    throw new Error('当前筛选条件下没有待攻克的活跃错题。');
  }
  return startSession({
    mode: 'wrongbook',
    ...(normalized.subjectId ? { subjectId: normalized.subjectId } : {}),
    questionIds,
    count: questionIds.length,
    policy,
    instantFeedback: true,
    shuffleOptions: true,
  });
}

/** 在错题本中手动重置错题状态（例如将「已攻克」重置回活跃错题池，连续答对归零并同步题目表）。 */
export async function resetWrongItemStatus(wrongItemId: string): Promise<void> {
  await writeAtomically(['wrongItems', 'questions'], async () => {
    const existing = await db.wrongItems.get(wrongItemId);
    if (!existing) return;
    await db.wrongItems.put({
      ...existing,
      status: 'open',
      consecutiveCorrect: 0,
    });
    const q = await db.questions.get(existing.questionId);
    if (q) {
      await db.questions.update(q.id, { consecutiveCorrect: 0 });
    }
  });
}

/** 复习评分档位（阶段 2 的 SM-2 会用；此处先给出类型，避免 UI 猜） */
export type Rating = ReviewRating;
