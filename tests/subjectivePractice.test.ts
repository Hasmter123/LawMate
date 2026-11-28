/**
 * 主观题判分、自评流与练习落库守门测试。
 *
 * 核心契约（docs/04-评分规则.md 第 6 节 与 ADR-0012）：
 * 1. 判分语义硬约束：
 *    - 用户点「跳过 / 未作答」=> 传空数组 []，scoreRubric 返回 unanswered，不进错题集；
 *    - 用户提交作答后进入自评、若一个点都没命中 => 使用 emptyVerdicts(rubric)，返回 wrong 并写入错题集；
 *    - 两者不得混用，也不得用 emptyVerdicts 代表 "跳过"。
 * 2. 争议改判留痕：disputedOverride 设为 true，分数相应变化。
 * 3. 统计层与结算口径一致：scoreAwarded（0–1 比例）落地，准确率与加权得分率计算无缝兼容。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { db } from '@/db/db';
import { applyDispute, emptyVerdicts } from '@/domain/rubric';
import { questionSchema } from '@/schemas';
import { finishSession, recordAnswer, startSession } from '@/useCases/practice';

function mockSubjectiveQuestion(id: string) {
  return questionSchema.parse({
    id,
    subjectId: 'civil-law',
    type: 'subjective',
    stem: '甲将相机借给乙，乙擅自以合理价格出卖给善意的丙并达成占有改定协议。丙能否善意取得相机所有权？',
    options: [],
    answerKeys: [],
    rubric: {
      maxScore: 10,
      points: [
        {
          id: 'p-conc',
          dimension: 'conclusion',
          label: '认定丙尚未取得相机所有权（通说）',
          maxScore: 2,
          lossReason: '未得出丙尚未取得所有权的结论',
          keywords: ['未取得所有权'],
          disputed: {
            note: '关于占有改定能否成立善意取得存在通说与少数说学说争议',
            alternatives: [
              {
                label: '按少数说认定丙已善意取得所有权',
                credit: 'full',
              },
              {
                label: '按折中说给予部分认可',
                credit: 'partial',
              },
            ],
          },
        },
        {
          id: 'p-basis',
          dimension: 'basis',
          label: '援引民法典第311条与第228条',
          maxScore: 3,
          lossReason: '未援引善意取得与占有改定法条',
          keywords: ['第311条', '第228条'],
          disputed: null,
        },
        {
          id: 'p-anal',
          dimension: 'analysis',
          label: '分析占有改定未发生实际占有移转',
          maxScore: 5,
          lossReason: '缺少占有改定对抗效力法理分析',
          keywords: ['直接占有', '公示公信'],
          disputed: null,
        },
      ],
    },
    analysis: '通说认为占有改定不能即时成立动产善意取得。',
    difficulty: 4,
    sourceIds: ['src_test_sub'],
    status: 'active',
    reviewStatus: 'reviewed',
    createdAt: 1,
    updatedAt: 1,
  });
}

beforeEach(async () => {
  await db.open();
  await Promise.all([
    db.questions.clear(),
    db.sessions.clear(),
    db.attempts.clear(),
    db.wrongItems.clear(),
    db.settings.clear(),
  ]);
  await db.questions.put(mockSubjectiveQuestion('q_sub_1'));
});

afterEach(async () => {
  await Promise.all([
    db.questions.clear(),
    db.sessions.clear(),
    db.attempts.clear(),
    db.wrongItems.clear(),
    db.settings.clear(),
  ]);
});

describe('法条背诵题（recite）', () => {
  it('recite 走自评链路判分，不会被当成「缺少正确答案」的 invalid', async () => {
    await db.questions.clear();
    await db.questions.put(
      questionSchema.parse({
        id: 'q_recite_1',
        subjectId: 'commercial-law',
        type: 'recite',
        stem: '《公司法》第三十五条的内容是什么？',
        options: [],
        answerKeys: [],
        rubric: {
          maxScore: 3,
          points: [
            {
              id: 'p0',
              dimension: 'conclusion',
              label: '完整背出《公司法》第三十五条',
              maxScore: 2,
              lossReason: '有整段遗漏',
              keywords: [],
              disputed: null,
            },
            {
              id: 'p1',
              dimension: 'basis',
              label: '公司成立后，股东不得抽逃出资。',
              maxScore: 1,
              lossReason: '该句漏背',
              keywords: [],
              disputed: null,
            },
          ],
        },
        sourceIds: ['src_test_recite'],
        status: 'active',
        reviewStatus: 'reviewed',
        createdAt: 1,
        updatedAt: 1,
      }),
    );

    const { session } = await startSession({
      mode: 'practice',
      type: 'recite',
      count: 1,
      policy: 'all-or-nothing',
      instantFeedback: true,
    });
    expect(session.questionIds).toEqual(['q_recite_1']);

    const res = await recordAnswer({
      sessionId: session.id,
      questionId: 'q_recite_1',
      rubricVerdicts: [
        { pointId: 'p0', hit: 'hit', score: 2, disputedOverride: false },
        { pointId: 'p1', hit: 'hit', score: 1, disputedOverride: false },
      ],
    });

    expect(res.attempt.verdict).toBe('correct');
    expect(res.attempt.scoreAwarded).toBe(1);
    // 客观判分器不许接这一单（否则会报「缺少正确答案」）
    expect(res.grade.verdict).not.toBe('invalid');
  });

  it('组卷按 recite 过滤时抽不到主观案例题', async () => {
    await db.questions.clear();
    await db.questions.put(mockSubjectiveQuestion('q_sub_1'));
    // 库里只有 subjective 时，recite 组卷应当明确报「没有符合条件的题目」，而不是硬塞
    await expect(
      startSession({
        mode: 'practice',
        type: 'recite',
        count: 5,
        policy: 'all-or-nothing',
        instantFeedback: true,
      }),
    ).rejects.toThrow(/没有符合条件的题目/);
  });
});

describe('主观题判分与作答落库', () => {
  it('跳过传 [] => unanswered 且不写 wrongItems', async () => {
    const { session } = await startSession({
      mode: 'practice',
      count: 1,
      policy: 'all-or-nothing',
      instantFeedback: true,
    });

    const res = await recordAnswer({
      sessionId: session.id,
      questionId: 'q_sub_1',
      rubricVerdicts: [],
    });

    expect(res.attempt.verdict).toBe('unanswered');
    expect(res.attempt.scoreAwarded).toBe(0);
    expect(res.attempt.isCorrect).toBe(false);
    expect(res.attempt.rubricVerdicts).toEqual([]);
    expect(res.grade.verdict).toBe('unanswered');

    // 严苛断言：未作答跳过绝不写入错题集
    const wrongCount = await db.wrongItems.count();
    expect(wrongCount).toBe(0);
  });

  it('用户进入自评但全 miss => wrong 且写入错题集', async () => {
    const { session } = await startSession({
      mode: 'practice',
      count: 1,
      policy: 'all-or-nothing',
      instantFeedback: true,
    });

    const question = await db.questions.get('q_sub_1');
    expect(question?.rubric).toBeDefined();

    // 用户提交作答后进入自评，但一个采分点都未命中（全 miss）
    const allMissVerdicts = emptyVerdicts(question!.rubric!);
    expect(allMissVerdicts.length).toBe(3);
    expect(allMissVerdicts.every((v) => v.hit === 'miss')).toBe(true);

    const res = await recordAnswer({
      sessionId: session.id,
      questionId: 'q_sub_1',
      rubricVerdicts: allMissVerdicts,
    });

    expect(res.attempt.verdict).toBe('wrong');
    expect(res.attempt.scoreAwarded).toBe(0);
    expect(res.attempt.isCorrect).toBe(false);
    expect(res.attempt.rubricVerdicts).toHaveLength(3);

    // 严苛断言：全 miss 判定为 wrong，必须记入错题集
    const wrongItems = await db.wrongItems.toArray();
    expect(wrongItems).toHaveLength(1);
    expect(wrongItems[0]?.questionId).toBe('q_sub_1');
    expect(wrongItems[0]?.wrongCount).toBe(1);
    expect(wrongItems[0]?.status).toBe('open');
  });

  it('部分命中采分点 => partial 且得分率正确', async () => {
    const { session } = await startSession({
      mode: 'practice',
      count: 1,
      policy: 'all-or-nothing',
      instantFeedback: true,
    });

    // 命中依据点（3分），分析点半对（2.5分），结论点未中（0分） => 总分 5.5 / 10 = 0.55
    const verdicts = [
      { pointId: 'p-conc', hit: 'miss' as const, score: 0, disputedOverride: false },
      { pointId: 'p-basis', hit: 'hit' as const, score: 3, disputedOverride: false },
      { pointId: 'p-anal', hit: 'partial' as const, score: 2.5, disputedOverride: false },
    ];

    const res = await recordAnswer({
      sessionId: session.id,
      questionId: 'q_sub_1',
      rubricVerdicts: verdicts,
    });

    expect(res.attempt.verdict).toBe('partial');
    expect(res.attempt.scoreAwarded).toBeCloseTo(0.55, 4);
    expect(res.attempt.isCorrect).toBe(false);

    // partial 亦计入错题
    expect(await db.wrongItems.count()).toBe(1);
  });

  it('争议改判 => disputedOverride 为 true 且分数变化', async () => {
    const { session } = await startSession({
      mode: 'practice',
      count: 1,
      policy: 'all-or-nothing',
      instantFeedback: true,
    });

    const question = (await db.questions.get('q_sub_1'))!;
    const concPoint = question.rubric!.points.find((p) => p.id === 'p-conc')!;

    // 初始状态：结论点 miss，其余两点命中（3 + 5 = 8分，得分率 0.8）
    const initialVerdicts = [
      { pointId: 'p-conc', hit: 'miss' as const, score: 0, disputedOverride: false },
      { pointId: 'p-basis', hit: 'hit' as const, score: 3, disputedOverride: false },
      { pointId: 'p-anal', hit: 'hit' as const, score: 5, disputedOverride: false },
    ];

    const res1 = await recordAnswer({
      sessionId: session.id,
      questionId: 'q_sub_1',
      rubricVerdicts: initialVerdicts,
    });

    expect(res1.attempt.verdict).toBe('partial');
    expect(res1.attempt.scoreAwarded).toBeCloseTo(0.8, 4);
    expect(res1.attempt.rubricVerdicts.find((v) => v.pointId === 'p-conc')?.disputedOverride).toBe(false);

    // 用户在争议点按替代观点改判（通过 applyDispute 获得 full credit）
    const overriddenConc = applyDispute(concPoint, 'full');
    expect(overriddenConc.disputedOverride).toBe(true);
    expect(overriddenConc.hit).toBe('hit');
    expect(overriddenConc.score).toBe(2);

    const updatedVerdicts = [
      overriddenConc,
      { pointId: 'p-basis', hit: 'hit' as const, score: 3, disputedOverride: false },
      { pointId: 'p-anal', hit: 'hit' as const, score: 5, disputedOverride: false },
    ];

    const res2 = await recordAnswer({
      sessionId: session.id,
      questionId: 'q_sub_1',
      rubricVerdicts: updatedVerdicts,
    });

    // 改判后满分 10 分，verdict 升为 correct，且留痕 disputedOverride
    expect(res2.attempt.verdict).toBe('correct');
    expect(res2.attempt.scoreAwarded).toBe(1);
    expect(res2.attempt.isCorrect).toBe(true);
    const concStored = res2.attempt.rubricVerdicts.find((v) => v.pointId === 'p-conc');
    expect(concStored?.disputedOverride).toBe(true);
    expect(concStored?.score).toBe(2);
  });

  it('交卷统计对主观题作答与跳过无缝兼容', async () => {
    // 增加第二道主观题
    await db.questions.put(mockSubjectiveQuestion('q_sub_2'));

    const { session } = await startSession({
      mode: 'practice',
      count: 2,
      policy: 'all-or-nothing',
      instantFeedback: true,
      questionIds: ['q_sub_1', 'q_sub_2'],
    });

    // 第一题全部命中（correct）
    await recordAnswer({
      sessionId: session.id,
      questionId: 'q_sub_1',
      rubricVerdicts: [
        { pointId: 'p-conc', hit: 'hit', score: 2, disputedOverride: false },
        { pointId: 'p-basis', hit: 'hit', score: 3, disputedOverride: false },
        { pointId: 'p-anal', hit: 'hit', score: 5, disputedOverride: false },
      ],
    });

    // 第二题跳过（unanswered）
    await recordAnswer({
      sessionId: session.id,
      questionId: 'q_sub_2',
      rubricVerdicts: [],
    });

    const { summary, session: finished } = await finishSession(session.id);

    expect(summary.total).toBe(2);
    expect(summary.correct).toBe(1);
    expect(summary.wrong).toBe(0);
    expect(summary.unanswered).toBe(1);
    // accuracy 分母只计 graded (correct + partial + wrong)，未答不影响正确率分母
    expect(summary.accuracy).toBe(1);
    expect(finished.stats.correct).toBe(1);
    expect(finished.stats.wrong).toBe(0);
  });
});
