import { describe, expect, it } from 'vitest';

import { applyDispute, emptyVerdicts, scoreRubric } from '@/domain/rubric';
import { subjectiveRubricSchema, type SubjectiveRubric } from '@/schemas';

function createRubric(overrides: Partial<SubjectiveRubric> = {}): SubjectiveRubric {
  return subjectiveRubricSchema.parse({
    maxScore: 6,
    points: [
      {
        id: 'c1',
        dimension: 'conclusion',
        label: '认定构成故意伤害罪（轻伤）',
        maxScore: 2,
        lossReason: '未给出正确定性结论',
      },
      {
        id: 'b1',
        dimension: 'basis',
        label: '引用《刑法》第234条第1款',
        maxScore: 2,
        lossReason: '未援引法条或法条依据偏差',
      },
      {
        id: 'a1',
        dimension: 'analysis',
        label: '结合持刀伤害情节与轻伤鉴定结论展开因果分析',
        maxScore: 2,
        lossReason: '未结合案情进行要件说理',
      },
    ],
    ...overrides,
  });
}

describe('主观题判分引擎：docs/04 §6.6 边界用例', () => {
  it('边界 1：结论全中、依据与分析全缺（结论对但缺说理，失分原因点名到点）', () => {
    const rubric = createRubric();
    const verdicts = [
      { pointId: 'c1', hit: 'hit' as const, score: 2, disputedOverride: false },
      { pointId: 'b1', hit: 'miss' as const, score: 0, disputedOverride: false },
      { pointId: 'a1', hit: 'miss' as const, score: 0, disputedOverride: false },
    ];

    const result = scoreRubric(rubric, verdicts);

    expect(result.verdict).toBe('partial');
    expect(result.rawScore).toBe(2);
    expect(result.maxScore).toBe(6);
    expect(result.scoreAwarded).toBeCloseTo(2 / 6, 5);
    expect(result.incomplete).toBe(false);

    // 维度层：结论 2/2，依据 0/2，分析 0/2
    expect(result.dimensions).toHaveLength(3);
    expect(result.dimensions[0]).toEqual({
      dimension: 'conclusion',
      awarded: 2,
      max: 2,
      hitCount: 1,
      pointCount: 1,
    });
    expect(result.dimensions[1]).toEqual({
      dimension: 'basis',
      awarded: 0,
      max: 2,
      hitCount: 0,
      pointCount: 1,
    });
    expect(result.dimensions[2]).toEqual({
      dimension: 'analysis',
      awarded: 0,
      max: 2,
      hitCount: 0,
      pointCount: 1,
    });

    // 采分点层：失分原因点名到点
    expect(result.lostPoints).toHaveLength(2);
    expect(result.lostPoints[0]).toEqual({
      pointId: 'b1',
      dimension: 'basis',
      label: '引用《刑法》第234条第1款',
      lossReason: '未援引法条或法条依据偏差',
      hint: undefined,
    });
    expect(result.lostPoints[1]).toEqual({
      pointId: 'a1',
      dimension: 'analysis',
      label: '结合持刀伤害情节与轻伤鉴定结论展开因果分析',
      lossReason: '未结合案情进行要件说理',
      hint: undefined,
    });
  });

  it('边界 2：法条条号引用偏差但说理正确（标注「依据偏差」而非判错）', () => {
    const rubric = createRubric();
    const verdicts = [
      { pointId: 'c1', hit: 'hit' as const, score: 2, disputedOverride: false },
      { pointId: 'b1', hit: 'partial' as const, score: 1, disputedOverride: false },
      { pointId: 'a1', hit: 'hit' as const, score: 2, disputedOverride: false },
    ];

    const result = scoreRubric(rubric, verdicts);

    expect(result.verdict).toBe('partial');
    expect(result.rawScore).toBe(5);
    expect(result.maxScore).toBe(6);
    expect(result.scoreAwarded).toBeCloseTo(5 / 6, 5);

    // 依据点半对，获得标注「依据偏差」
    expect(result.lostPoints).toHaveLength(1);
    expect(result.lostPoints[0]).toEqual({
      pointId: 'b1',
      dimension: 'basis',
      label: '引用《刑法》第234条第1款',
      lossReason: '未援引法条或法条依据偏差',
      hint: '依据偏差',
    });
  });

  it('边界 3：学说争议题答成替代观点（不扣分，disputedOverride=true）', () => {
    const rubric = createRubric({
      points: [
        {
          id: 'c1',
          dimension: 'conclusion',
          label: '认定构成故意杀人罪（未遂）',
          maxScore: 2,
          lossReason: '未给出定性结论',
          keywords: [],
          disputed: {
            note: '关于行为人主观故意认定存在杀人故意与伤害故意之争议',
            alternatives: [
              { label: '认定构成故意伤害罪（致人重伤）', credit: 'full' },
              { label: '认定构成过失致人重伤罪', credit: 'partial' },
            ],
          },
        },
        {
          id: 'b1',
          dimension: 'basis',
          label: '引用法条依据',
          maxScore: 2,
          lossReason: '未引法条',
          keywords: [],
          disputed: null,
        },
        {
          id: 'a1',
          dimension: 'analysis',
          label: '案情要件分析',
          maxScore: 2,
          lossReason: '未分析',
          keywords: [],
          disputed: null,
        },
      ],
    });

    // 答成替代观点，UI 改判后应用 full credit
    const overridden = applyDispute(rubric.points[0]!, 'full');
    expect(overridden.disputedOverride).toBe(true);
    expect(overridden.hit).toBe('hit');
    expect(overridden.score).toBe(2);

    const verdicts = [
      overridden,
      { pointId: 'b1', hit: 'hit' as const, score: 2, disputedOverride: false },
      { pointId: 'a1', hit: 'hit' as const, score: 2, disputedOverride: false },
    ];

    const result = scoreRubric(rubric, verdicts);

    expect(result.verdict).toBe('correct');
    expect(result.scoreAwarded).toBe(1);
    expect(result.rawScore).toBe(6);
    expect(result.lostPoints).toHaveLength(0);
    expect(result.disputeHints).toHaveLength(0);
  });

  it('边界 4：三段全中（correct，rate == 1）', () => {
    const rubric = createRubric();
    const verdicts = [
      { pointId: 'c1', hit: 'hit' as const, score: 2, disputedOverride: false },
      { pointId: 'b1', hit: 'hit' as const, score: 2, disputedOverride: false },
      { pointId: 'a1', hit: 'hit' as const, score: 2, disputedOverride: false },
    ];

    const result = scoreRubric(rubric, verdicts);

    expect(result.verdict).toBe('correct');
    expect(result.scoreAwarded).toBe(1);
    expect(result.rawScore).toBe(6);
    expect(result.maxScore).toBe(6);
    expect(result.lostPoints).toHaveLength(0);
    expect(result.disputeHints).toHaveLength(0);
    expect(result.incomplete).toBe(false);
  });

  it('边界 5：空白作答（unanswered，不进错题）', () => {
    const rubric = createRubric();
    const result = scoreRubric(rubric, []);

    expect(result.verdict).toBe('unanswered');
    expect(result.scoreAwarded).toBe(0);
    expect(result.rawScore).toBe(0);
    expect(result.maxScore).toBe(6);
    expect(result.lostPoints).toHaveLength(0);
    expect(result.disputeHints).toHaveLength(0);
    expect(result.incomplete).toBe(false);

    // 维度结构依然完整展现（满分展示，实得 0）
    expect(result.dimensions).toHaveLength(3);
    expect(result.dimensions[0]).toEqual({
      dimension: 'conclusion',
      awarded: 0,
      max: 2,
      hitCount: 0,
      pointCount: 1,
    });
  });

  it('边界 6：采分点分值之和 ≠ maxScore（invalid）', () => {
    const badRubric = {
      maxScore: 10,
      points: createRubric().points,
    } as unknown as SubjectiveRubric;

    const result = scoreRubric(badRubric, []);

    expect(result.verdict).toBe('invalid');
    expect(result.scoreAwarded).toBe(0);
    expect(result.dataError).toContain('不一致');
  });

  it('边界 7：某维度无采分点（该维度不计入分母，不显示 0/0）', () => {
    const rubricWithoutBasis = subjectiveRubricSchema.parse({
      maxScore: 6,
      points: [
        {
          id: 'c1',
          dimension: 'conclusion',
          label: '认定故意伤害罪',
          maxScore: 3,
          lossReason: '缺结论',
        },
        {
          id: 'a1',
          dimension: 'analysis',
          label: '分析因果关系',
          maxScore: 3,
          lossReason: '缺说理',
        },
      ],
    });

    const verdicts = [
      { pointId: 'c1', hit: 'hit' as const, score: 3, disputedOverride: false },
      { pointId: 'a1', hit: 'hit' as const, score: 3, disputedOverride: false },
    ];

    const result = scoreRubric(rubricWithoutBasis, verdicts);

    expect(result.verdict).toBe('correct');
    expect(result.dimensions).toHaveLength(2);
    expect(result.dimensions.map((d) => d.dimension)).toEqual(['conclusion', 'analysis']);
    expect(result.dimensions.some((d) => d.dimension === 'basis')).toBe(false);
  });

  it('边界 8：自评引用不存在的 pointId（invalid）', () => {
    const rubric = createRubric();
    const verdicts = [
      { pointId: 'c1', hit: 'hit' as const, score: 2, disputedOverride: false },
      { pointId: 'non_existent_point', hit: 'hit' as const, score: 2, disputedOverride: false },
    ];

    const result = scoreRubric(rubric, verdicts);

    expect(result.verdict).toBe('invalid');
    expect(result.scoreAwarded).toBe(0);
    expect(result.dataError).toContain('不存在的采分点');
    expect(result.dataError).toContain('non_existent_point');
  });

  it('边界 9：采分点 maxScore = 0（合法，只作说明，不参与算分）', () => {
    const rubricWithZeroPoint = subjectiveRubricSchema.parse({
      maxScore: 6,
      points: [
        ...createRubric().points,
        {
          id: 'note_point',
          dimension: 'analysis',
          label: '学界观点背景补充说明（仅供参考，不计分）',
          maxScore: 0,
          lossReason: '未提及背景说明',
        },
      ],
    });

    const verdicts = [
      { pointId: 'c1', hit: 'hit' as const, score: 2, disputedOverride: false },
      { pointId: 'b1', hit: 'hit' as const, score: 2, disputedOverride: false },
      { pointId: 'a1', hit: 'hit' as const, score: 2, disputedOverride: false },
      { pointId: 'note_point', hit: 'miss' as const, score: 0, disputedOverride: false },
    ];

    const result = scoreRubric(rubricWithZeroPoint, verdicts);

    expect(result.verdict).toBe('correct');
    expect(result.scoreAwarded).toBe(1);
    expect(result.rawScore).toBe(6);
    expect(result.maxScore).toBe(6);
    // 0 分说明点 miss 时不计为失分点
    expect(result.lostPoints).toHaveLength(0);
  });
});

describe('主观题判分引擎：进阶与辅助能力', () => {
  it('emptyVerdicts 为全部采分点生成初始 miss 记录', () => {
    const rubric = createRubric();
    const defaults = emptyVerdicts(rubric);

    expect(defaults).toHaveLength(3);
    expect(defaults.map((d) => d.pointId)).toEqual(['c1', 'b1', 'a1']);
    expect(defaults.every((d) => d.hit === 'miss' && d.score === 0 && !d.disputedOverride)).toBe(true);
  });

  it('applyDispute 支持 partial 与 none 档位', () => {
    const rubric = createRubric();
    const point = rubric.points[0]!;

    const partialVerdict = applyDispute(point, 'partial');
    expect(partialVerdict).toEqual({
      pointId: 'c1',
      hit: 'partial',
      score: 1,
      disputedOverride: true,
    });

    const noneVerdict = applyDispute(point, 'none');
    expect(noneVerdict).toEqual({
      pointId: 'c1',
      hit: 'miss',
      score: 0,
      disputedOverride: true,
    });
  });

  it('部分缺失自评时，缺失项按 miss 计且标记 incomplete = true', () => {
    const rubric = createRubric();
    // 仅提交了 c1，缺失 b1 和 a1
    const verdicts = [{ pointId: 'c1', hit: 'hit' as const, score: 2, disputedOverride: false }];

    const result = scoreRubric(rubric, verdicts);

    expect(result.incomplete).toBe(true);
    expect(result.verdict).toBe('partial');
    expect(result.rawScore).toBe(2);
    expect(result.maxScore).toBe(6);
    expect(result.scoreAwarded).toBeCloseTo(2 / 6, 5);

    expect(result.lostPoints).toHaveLength(2);
    expect(result.lostPoints.map((lp) => lp.pointId)).toEqual(['b1', 'a1']);
    expect(result.lostPoints.every((lp) => lp.hint === '未自评')).toBe(true);
  });

  it('全部自评为 miss 时返回 wrong 而不是 unanswered', () => {
    const rubric = createRubric();
    const verdicts = [
      { pointId: 'c1', hit: 'miss' as const, score: 0, disputedOverride: false },
      { pointId: 'b1', hit: 'miss' as const, score: 0, disputedOverride: false },
      { pointId: 'a1', hit: 'miss' as const, score: 0, disputedOverride: false },
    ];

    const result = scoreRubric(rubric, verdicts);

    expect(result.verdict).toBe('wrong');
    expect(result.scoreAwarded).toBe(0);
    expect(result.rawScore).toBe(0);
    expect(result.incomplete).toBe(false);
    expect(result.lostPoints).toHaveLength(3);
  });

  it('未改判的争议采分点评为 miss 时，必须输出 disputeHints', () => {
    const rubric = createRubric({
      points: [
        {
          id: 'c1',
          dimension: 'conclusion',
          label: '认定故意杀人罪',
          maxScore: 2,
          lossReason: '未认定',
          keywords: [],
          disputed: {
            note: '故意认定存在学说争议',
            alternatives: [{ label: '认定故意伤害', credit: 'full' }],
          },
        },
        {
          id: 'b1',
          dimension: 'basis',
          label: '法条',
          maxScore: 2,
          lossReason: '未引',
          keywords: [],
          disputed: null,
        },
        {
          id: 'a1',
          dimension: 'analysis',
          label: '分析',
          maxScore: 2,
          lossReason: '未析',
          keywords: [],
          disputed: null,
        },
      ],
    });

    const verdicts = [
      { pointId: 'c1', hit: 'miss' as const, score: 0, disputedOverride: false },
      { pointId: 'b1', hit: 'hit' as const, score: 2, disputedOverride: false },
      { pointId: 'a1', hit: 'hit' as const, score: 2, disputedOverride: false },
    ];

    const result = scoreRubric(rubric, verdicts);

    expect(result.disputeHints).toHaveLength(1);
    expect(result.disputeHints[0]).toEqual({
      pointId: 'c1',
      note: '故意认定存在学说争议',
      alternatives: [{ label: '认定故意伤害', credit: 'full' }],
    });
    expect(result.lostPoints[0]?.hint).toBe('存在学说争议，可参考替代观点');
  });

  it('自评记录中采分点 id 重复判为 invalid', () => {
    const rubric = createRubric();
    const verdicts = [
      { pointId: 'c1', hit: 'hit' as const, score: 2, disputedOverride: false },
      { pointId: 'c1', hit: 'miss' as const, score: 0, disputedOverride: false },
    ];

    const result = scoreRubric(rubric, verdicts);

    expect(result.verdict).toBe('invalid');
    expect(result.dataError).toContain('自评记录采分点 id 重复');
  });
});
