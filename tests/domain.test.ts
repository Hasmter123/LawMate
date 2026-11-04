import { describe, expect, it } from 'vitest';

import { contentHash, deriveQuestionId, normalizedContent } from '@/domain/questionHash';
import { pickQuestions, matchesFilter, shuffle } from '@/domain/selection';
import { questionSchema } from '@/schemas';

const base = {
  type: 'single' as const,
  stem: '  甲  杀乙  ',
  options: [
    { key: 'A', text: '选项一' },
    { key: 'B', text: '选项二' },
  ],
  answerKeys: ['A'],
};

describe('contentHash', () => {
  it('空白差异不影响哈希', () => {
    const a = contentHash(base);
    const b = contentHash({ ...base, stem: '甲 杀乙' });
    expect(a).toBe(b);
  });

  it('选项顺序不影响哈希', () => {
    const a = contentHash(base);
    const b = contentHash({ ...base, options: [...base.options].reverse() });
    expect(a).toBe(b);
  });

  it('答案不同则哈希不同', () => {
    expect(contentHash(base)).not.toBe(contentHash({ ...base, answerKeys: ['B'] }));
  });

  it('题干改动会改变哈希', () => {
    expect(contentHash(base)).not.toBe(contentHash({ ...base, stem: '甲杀丙' }));
  });

  it('归一化文本包含题型与答案，便于排查', () => {
    const text = normalizedContent(base);
    expect(text).toContain('single');
    expect(text).toContain('A');
  });

  it('缺 id 时按哈希派生稳定 id', () => {
    const id1 = deriveQuestionId(base, 'xf');
    const id2 = deriveQuestionId({ ...base, stem: '甲 杀乙' }, 'xf');
    expect(id1).toBe(id2);
    expect(id1).toMatch(/^q_xf_[0-9a-f]{10}$/);
  });
});

function makeQuestion(id: string, over: Record<string, unknown> = {}) {
  return questionSchema.parse({
    id,
    subjectId: 'criminal-law',
    type: 'single',
    stem: `题干 ${id}`,
    options: [
      { key: 'A', text: '甲' },
      { key: 'B', text: '乙' },
    ],
    answerKeys: ['A'],
    status: 'active',
    reviewStatus: 'reviewed',
    createdAt: 1,
    updatedAt: 1,
    ...over,
  });
}

describe('selection', () => {
  const pool = [
    makeQuestion('q1', { subjectId: 'criminal-law', tags: ['x'] }),
    makeQuestion('q2', { subjectId: 'civil-law' }),
    makeQuestion('q3', { subjectId: 'criminal-law', type: 'multi', answerKeys: ['A', 'B'] }),
    makeQuestion('q4', { subjectId: 'criminal-law', status: 'retired' }),
    makeQuestion('q5', { subjectId: 'criminal-law', reviewStatus: 'draft' }),
    makeQuestion('q6', { subjectId: 'criminal-law', disputed: true }),
  ];

  it('只抽未退役的题；审核状态不再影响抽题', () => {
    const r = pickQuestions(pool, { subjectId: 'criminal-law' }, 10, () => 0);
    expect(r.picked.map((q) => q.id).sort()).toEqual(['q1', 'q3', 'q5', 'q6']);
  });

  it('排除争议题时生效', () => {
    const r = pickQuestions(pool, { subjectId: 'criminal-law', includeDisputed: false }, 10, () => 0);
    expect(r.picked.map((q) => q.id).sort()).toEqual(['q1', 'q3', 'q5']);
  });

  it('题量不足时如实报告缺口，而不是悄悄少给', () => {
    const r = pickQuestions(pool, { subjectId: 'criminal-law' }, 6, () => 0);
    expect(r.picked).toHaveLength(4);
    expect(r.shortfall).toBe(2);
    expect(r.available).toBe(4);
  });

  it('题型筛选生效', () => {
    const r = pickQuestions(pool, { type: 'multi' }, 10, () => 0);
    expect(r.picked.map((q) => q.id)).toEqual(['q3']);
  });

  it('shuffle 不修改原数组', () => {
    const arr = [1, 2, 3, 4];
    const out = shuffle(arr, () => 0.5);
    expect(arr).toEqual([1, 2, 3, 4]);
    expect(out).toHaveLength(4);
  });

  it('matchesFilter 与抽题口径一致：退役题排除，未审核的题照常纳入', () => {
    expect(matchesFilter(pool[3]!, {})).toBe(false); // retired
    expect(matchesFilter(pool[4]!, {})).toBe(true); // reviewStatus=draft 但仍可用
    expect(matchesFilter(pool[0]!, {})).toBe(true);
  });
});
