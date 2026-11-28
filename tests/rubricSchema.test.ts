/**
 * schema v3 的门槛测试：主观题的采分点结构必须"错一点就进不来"。
 *
 * 这些用例保护的是数据结构本身（Hermes 负责的层），
 * 引擎算分逻辑的用例在 tests/rubric.test.ts（派发实现）。
 */
import { describe, expect, it } from 'vitest';

import { contentHash } from '@/domain/questionHash';
import { questionSchema, subjectiveRubricSchema, type SubjectiveRubric } from '@/schemas';

const NOW = Date.UTC(2026, 0, 1);

function rubric(overrides: Partial<SubjectiveRubric> = {}): SubjectiveRubric {
  return subjectiveRubricSchema.parse({
    maxScore: 6,
    points: [
      {
        id: 'c1',
        dimension: 'conclusion',
        label: '认定构成故意伤害罪',
        maxScore: 2,
        lossReason: '未给出罪名结论',
      },
      { id: 'b1', dimension: 'basis', label: '引《刑法》第234条', maxScore: 2, lossReason: '未引法条' },
      {
        id: 'a1',
        dimension: 'analysis',
        label: '结合伤害结果与因果关系说明',
        maxScore: 2,
        lossReason: '未结合案情说理',
      },
    ],
    ...overrides,
  });
}

function subjective(overrides: Record<string, unknown> = {}) {
  return {
    id: 'q_xf_9001',
    subjectId: 'criminal-law',
    type: 'subjective',
    stem: '甲持刀将乙砍成轻伤，问甲的行为如何定性？',
    options: [],
    answerKeys: [],
    rubric: rubric(),
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

describe('主观题 schema', () => {
  it('合法主观题可以入库', () => {
    const parsed = questionSchema.safeParse(subjective());
    expect(parsed.success).toBe(true);
  });

  it('缺 rubric 不接受', () => {
    expect(questionSchema.safeParse(subjective({ rubric: null })).success).toBe(false);
  });

  it('主观题带选项不接受', () => {
    const bad = subjective({ options: [{ key: 'A', text: '故意伤害罪' }] });
    expect(questionSchema.safeParse(bad).success).toBe(false);
  });

  it('主观题带 answerKeys 不接受', () => {
    expect(questionSchema.safeParse(subjective({ answerKeys: ['A'] })).success).toBe(false);
  });

  it('客观题带 rubric 不接受（避免误以为按采分点给分）', () => {
    const bad = {
      id: 'q_xf_0001',
      subjectId: 'criminal-law',
      type: 'single',
      stem: '题干',
      options: [
        { key: 'A', text: '甲' },
        { key: 'B', text: '乙' },
      ],
      answerKeys: ['A'],
      rubric: rubric(),
      createdAt: NOW,
      updatedAt: NOW,
    };
    expect(questionSchema.safeParse(bad).success).toBe(false);
  });

  it('采分点分值之和必须等于满分', () => {
    expect(subjectiveRubricSchema.safeParse({ maxScore: 10, points: rubric().points }).success).toBe(
      false,
    );
  });

  it('采分点 id 不可重复', () => {
    const points = [
      ...rubric().points,
      { id: 'c1', dimension: 'analysis', label: '重复 id', maxScore: 0, lossReason: '重复' },
    ];
    expect(subjectiveRubricSchema.safeParse({ maxScore: 6, points }).success).toBe(false);
  });

  it('必须至少有一个结论采分点', () => {
    const points = rubric().points.filter((p) => p.dimension !== 'conclusion');
    expect(subjectiveRubricSchema.safeParse({ maxScore: 6, points }).success).toBe(false);
  });

  it('争议采分点需要说明与替代观点', () => {
    const points = rubric().points.map((p) =>
      p.id === 'c1'
        ? {
            ...p,
            disputed: {
              note: '部分学者主张过失致人死亡',
              alternatives: [{ label: '认定过失致人死亡罪', credit: 'partial' as const }],
            },
          }
        : p,
    );
    expect(subjectiveRubricSchema.safeParse({ maxScore: 6, points }).success).toBe(true);
  });
});

describe('contentHash 兼容', () => {
  it('客观题哈希不含 rubric 段，保持与旧版本逐字一致', () => {
    const objective = {
      type: 'single',
      stem: '题干',
      options: [{ key: 'A', text: '甲' }],
      answerKeys: ['A'],
    };
    expect(contentHash(objective)).toBe(contentHash({ ...objective, rubric: undefined }));
    expect(contentHash(objective)).toHaveLength(16);
  });

  it('改动采分点会让主观题哈希变化', () => {
    const base = { type: 'subjective', stem: '案例', options: [], answerKeys: [] };
    const a = contentHash({ ...base, rubric: rubric() });
    const b = contentHash({
      ...base,
      rubric: rubric({ points: rubric().points.map((p) => (p.id === 'a1' ? { ...p, maxScore: 3 } : p)), maxScore: 7 }),
    });
    expect(a).not.toBe(b);
  });
});
