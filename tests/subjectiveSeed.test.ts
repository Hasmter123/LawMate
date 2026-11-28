/**
 * 内置主观题样例（seed/subjective-cases.json）的内容守门：
 * 题目结构、三段齐全、争议点带 full/partial 档、来源可解析且诚实标注为 AI 起草。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { scoreRubric } from '@/domain/rubric';
import { isAiSimulated } from '@/domain/questionOrigin';
import { questionBankSchema, RUBRIC_DIMENSION_ORDER } from '@/schemas';

const bank = questionBankSchema.parse(
  JSON.parse(readFileSync(path.resolve(process.cwd(), 'seed', 'subjective-cases.json'), 'utf8')),
);

describe('主观题样例种子', () => {
  it('恰好两道：民法与刑法，均为 subjective 且有 rubric', () => {
    expect(bank.questions).toHaveLength(2);
    expect(bank.questions.map((q) => q.subjectId).sort()).toEqual(['civil-law', 'criminal-law']);
    for (const q of bank.questions) {
      expect(q.type).toBe('subjective');
      expect(q.options).toEqual([]);
      expect(q.answerKeys).toEqual([]);
      expect(q.rubric).not.toBeNull();
    }
  });

  it('三段齐全，且满分 = 采分点分值之和', () => {
    for (const q of bank.questions) {
      const rubric = q.rubric!;
      for (const dim of RUBRIC_DIMENSION_ORDER) {
        expect(rubric.points.some((p) => p.dimension === dim), `${q.id} 缺少 ${dim}`).toBe(true);
      }
      expect(rubric.points.reduce((s, p) => s + p.maxScore, 0)).toBe(rubric.maxScore);
      // 全部命中 => correct；全部 miss 的自评 => wrong
      const allHit = rubric.points.map((p) => ({
        pointId: p.id,
        hit: 'hit' as const,
        score: p.maxScore,
        disputedOverride: false,
      }));
      expect(scoreRubric(rubric, allHit).verdict).toBe('correct');
    }
  });

  it('每题至少一处学说争议，替代观点同时覆盖 full 与 partial 档', () => {
    for (const q of bank.questions) {
      const disputed = q.rubric!.points.filter((p) => p.disputed !== null);
      expect(disputed.length, `${q.id} 没有学说争议点`).toBeGreaterThanOrEqual(1);
      const credits = new Set(disputed.flatMap((p) => p.disputed!.alternatives.map((a) => a.credit)));
      expect(credits.has('full')).toBe(true);
      expect(credits.has('partial')).toBe(true);
    }
  });

  it('来源可解析、不为空，且诚实标注为 AI 起草（不冒充真题/官方）', () => {
    const ids = new Set(bank.sources.map((s) => s.id));
    for (const q of bank.questions) {
      expect(q.sourceIds.length).toBeGreaterThan(0);
      for (const id of q.sourceIds) expect(ids.has(id), `${q.id} 引用了不存在的来源 ${id}`).toBe(true);
    }
    expect(isAiSimulated(bank.sources)).toBe(true);
    for (const s of bank.sources) {
      expect(s.kind).toBe('ai_generated');
      expect(s.publisher).toBe('');
    }
  });
});
