import { describe, expect, it } from 'vitest';

import {
  appSettingsSchema,
  lawVersionSchema,
  questionBankSchema,
  questionSchema,
  sourceSchema,
} from '@/schemas';

const NOW = 1_700_000_000_000;

function baseQuestion(overrides: Record<string, unknown> = {}) {
  return {
    id: 'q_xf_0001',
    subjectId: 'criminal-law',
    type: 'single',
    stem: '甲欲杀乙，误将丙认作乙而杀害，甲的行为属于：',
    options: [
      { key: 'A', text: '对象错误，成立故意杀人罪既遂' },
      { key: 'B', text: '打击错误，成立故意杀人罪未遂' },
    ],
    answerKeys: ['A'],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

describe('questionSchema', () => {
  it('接受结构自洽的单选题', () => {
    expect(questionSchema.safeParse(baseQuestion()).success).toBe(true);
  });

  it('拒绝答案不在选项中的题', () => {
    const r = questionSchema.safeParse(baseQuestion({ answerKeys: ['C'] }));
    expect(r.success).toBe(false);
  });

  it('拒绝单选题给多个答案', () => {
    const r = questionSchema.safeParse(baseQuestion({ answerKeys: ['A', 'B'] }));
    expect(r.success).toBe(false);
  });

  it('拒绝选项编号重复', () => {
    const r = questionSchema.safeParse(
      baseQuestion({
        options: [
          { key: 'A', text: '甲' },
          { key: 'A', text: '乙' },
        ],
      }),
    );
    expect(r.success).toBe(false);
  });

  it('拒绝判断题不是 2 个选项', () => {
    const r = questionSchema.safeParse(
      baseQuestion({
        type: 'tf',
        options: [
          { key: 'A', text: '正确' },
          { key: 'B', text: '错误' },
          { key: 'C', text: '不确定' },
        ],
        answerKeys: ['A'],
      }),
    );
    expect(r.success).toBe(false);
  });

  it('多选题至少 2 个答案，不定项可以只有 1 个', () => {
    const options = [
      { key: 'A', text: '甲' },
      { key: 'B', text: '乙' },
      { key: 'C', text: '丙' },
    ];
    expect(questionSchema.safeParse(baseQuestion({ type: 'multi', options, answerKeys: ['A'] })).success).toBe(false);
    expect(questionSchema.safeParse(baseQuestion({ type: 'multi', options, answerKeys: ['A', 'B'] })).success).toBe(true);
    expect(
      questionSchema.safeParse(baseQuestion({ type: 'indefinite', options, answerKeys: ['C'] })).success,
    ).toBe(true);
  });

  it('未给难度/状态时填默认值，而不是留 undefined', () => {
    const parsed = questionSchema.parse(baseQuestion());
    expect(parsed.difficulty).toBe(3);
    expect(parsed.status).toBe('draft');
    expect(parsed.reviewStatus).toBe('draft');
    expect(parsed.stats).toEqual({ attempts: 0, correct: 0, lastAnsweredAt: null });
  });
});

describe('sourceSchema', () => {
  const base = {
    id: 'src_criminal_code',
    kind: 'statute',
    title: '中华人民共和国刑法',
    createdAt: NOW,
    updatedAt: NOW,
  };

  it('法条类来源必须绑定 lawVersionId', () => {
    expect(sourceSchema.safeParse(base).success).toBe(false);
    expect(sourceSchema.safeParse({ ...base, lawVersionId: 'lv_criminal_2023' }).success).toBe(true);
  });

  it('教材类来源不得绑定 lawVersionId', () => {
    const r = sourceSchema.safeParse({ ...base, kind: 'textbook', lawVersionId: 'lv_criminal_2023' });
    expect(r.success).toBe(false);
  });
});

describe('lawVersionSchema', () => {
  it('拒绝失效日早于生效日', () => {
    const r = lawVersionSchema.safeParse({
      id: 'lv_x',
      lawName: '测试法',
      effectiveFrom: '2024-01-01',
      effectiveTo: '2023-01-01',
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(r.success).toBe(false);
  });
});

describe('questionBankSchema', () => {
  const bank = {
    spec: 'lawmate.questionbank',
    specVersion: 1,
    meta: { title: '刑法总则测试卷' },
    sources: [],
    questions: [
      {
        subjectId: 'criminal-law',
        type: 'single',
        stem: '测试题干',
        options: [
          { key: 'A', text: '甲' },
          { key: 'B', text: '乙' },
        ],
        answerKeys: ['A'],
      },
    ],
  };

  it('接受最小合法题库文件', () => {
    expect(questionBankSchema.safeParse(bank).success).toBe(true);
  });

  it('拒绝错误的 spec 标识', () => {
    expect(questionBankSchema.safeParse({ ...bank, spec: 'other' }).success).toBe(false);
  });

  it('拒绝空题目列表', () => {
    expect(questionBankSchema.safeParse({ ...bank, questions: [] }).success).toBe(false);
  });

  it('拒绝题目 id 重复', () => {
    const q = { ...bank.questions[0], id: 'q_dup' };
    const r = questionBankSchema.safeParse({ ...bank, questions: [q, q] });
    expect(r.success).toBe(false);
  });
});

describe('appSettingsSchema', () => {
  it('空对象解析为完整默认值', () => {
    expect(appSettingsSchema.parse({})).toEqual({
      scoringPolicy: 'all-or-nothing',
      dailyNewCards: 20,
      dailyReviewLimit: 200,
      masteryConsecutiveCorrect: 2,
      autoCreateCardOnWrong: true,
      theme: 'system',
      // 2026-11-26 新增：备考目标（考试日期与每日刷题上限）
      examDate: null,
      dailyQuestionLimit: 0,
    });
  });

  it('考试日期只接受 YYYY-MM-DD', () => {
    expect(appSettingsSchema.safeParse({ examDate: '2027-06-15' }).success).toBe(true);
    expect(appSettingsSchema.safeParse({ examDate: '2027/06/15' }).success).toBe(false);
    expect(appSettingsSchema.safeParse({ examDate: '2027-6-5' }).success).toBe(false);
  });

  it('拒绝越界的新卡上限', () => {
    expect(appSettingsSchema.safeParse({ dailyNewCards: 9999 }).success).toBe(false);
  });
});
