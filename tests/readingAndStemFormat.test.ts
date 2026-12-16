import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { db } from '@/db/db';
import {
  loadHighlightActors,
  loadReadingDensity,
  READING_SCALES,
  saveHighlightActors,
  saveReadingDensity,
} from '@/domain/readingPrefs';
import {
  splitActorSegments,
  splitLongNarrative,
  structureLegalStem,
} from '@/domain/stemFormat';
import { questionSchema } from '@/schemas';
import { markAttemptUncertain, recordAnswer, startSession } from '@/useCases/practice';

function makeQuestion(id = 'q_uncertain_01') {
  return questionSchema.parse({
    id,
    subjectId: 'civil-law',
    type: 'single',
    stem: '甲某与乙某签订买卖合同。关于本案合同效力，下列哪一说法是正确的？',
    options: [
      { key: 'A', text: '合同有效' },
      { key: 'B', text: '合同无效' },
    ],
    answerKeys: ['A'],
    analysis: '依据《民法典》第143条，意思表示真实且不违背强制性规定的民事法律行为有效。',
    sourceIds: ['src_1'],
    status: 'active',
    reviewStatus: 'reviewed',
    createdAt: 1000,
    updatedAt: 1000,
  });
}

beforeEach(async () => {
  localStorage.clear();
  await db.open();
  await Promise.all([
    db.questions.clear(),
    db.sessions.clear(),
    db.attempts.clear(),
    db.wrongItems.clear(),
    db.cards.clear(),
    db.settings.clear(),
  ]);
});

afterEach(async () => {
  localStorage.clear();
  await Promise.all([
    db.questions.clear(),
    db.sessions.clear(),
    db.attempts.clear(),
    db.wrongItems.clear(),
    db.cards.clear(),
    db.settings.clear(),
  ]);
});

describe('阅读偏好（Aa 三档密度 + 人物标色持久化）', () => {
  it('默认标准模式（15px/1.72）并支持三档持久化', () => {
    expect(loadReadingDensity()).toBe('standard');
    expect(READING_SCALES.compact.stemFontPx).toBe(14);
    expect(READING_SCALES.standard.stemFontPx).toBe(15);
    expect(READING_SCALES.standard.stemLineHeight).toBe(1.72);
    expect(READING_SCALES.standard.optionFontPx).toBe(14);
    expect(READING_SCALES.relaxed.stemFontPx).toBe(16.5);
    expect(READING_SCALES.relaxed.optionFontPx).toBe(15);

    saveReadingDensity('relaxed');
    expect(loadReadingDensity()).toBe('relaxed');

    expect(loadHighlightActors()).toBe(true);
    saveHighlightActors(false);
    expect(loadHighlightActors()).toBe(false);
  });
});

describe('法学题干智能结构化渲染', () => {
  it('自动剥离末尾设问句与前置案情', () => {
    const stem =
      '甲某将名贵相机借给乙某使用，乙某未经甲某同意以市场价卖给不知情的丙某并完成交付。关于本案所有权归属，下列哪一说法是正确的？';
    const res = structureLegalStem(stem);
    expect(res.narrativeParagraphs).toHaveLength(1);
    expect(res.narrativeParagraphs[0]).toContain('完成交付。');
    expect(res.prompt).toBe('关于本案所有权归属，下列哪一说法是正确的？');
  });

  it('超过 140 字且无换行的长案情按句号智能拆成 2~3 个自然段', () => {
    const longCase =
      '甲公司于2025年3月与乙公司签订设备采购合同，约定货款总额为二百万元，分三期支付。' +
      '合同签订后，甲公司按约交付首批核心设备并经乙公司验收合格，乙公司支付了首期款六十万元。' +
      '随后乙公司因资金链紧张，未经甲公司同意将部分设备质押给丙银行以获取流动贷款。' +
      '丙银行工作人员在审查时发现设备铭牌标注所有权保留字样，但仍办理了动产质押登记手续。';
    expect(longCase.length).toBeGreaterThan(140);
    const paras = splitLongNarrative(longCase);
    expect(paras.length).toBeGreaterThanOrEqual(2);
    expect(paras.length).toBeLessThanOrEqual(3);
    expect(paras.join('')).toBe(longCase);
  });

  it('人物代号切分精准匹配甲乙丙丁且不误伤日常词', () => {
    const segs = splitActorSegments('甲某将财物交给乙公司，丙与丁共同藏匿；但指甲、乙肝和园丁不是人物代号。');
    const actors = segs.filter((s) => s.kind === 'actor').map((s) => s.text);
    expect(actors).toEqual(['甲某', '乙公司', '丙', '丁']);
  });
});

describe('不确定（蒙题）标记闭环', () => {
  it('作答前勾选「不确定」即使答对也会进错题重刷池并生成 SM-2 记忆卡', async () => {
    const q = makeQuestion('q_guess_1');
    await db.questions.add(q);

    const { session } = await startSession({
      mode: 'practice',
      count: 1,
      policy: 'all-or-nothing',
      instantFeedback: true,
    });
    const res = await recordAnswer({
      sessionId: session.id,
      questionId: q.id,
      selectedKeys: ['A'],
      uncertain: true,
    });

    expect(res.grade.verdict).toBe('correct');
    expect(res.attempt.confidence).toBe(1);

    const wi = await db.wrongItems.get(`wi_${q.id}`);
    expect(wi?.status).toBe('open');
    expect(wi?.consecutiveCorrect).toBe(0);

    const card = await db.cards.get(`cd_q_${q.id}`);
    expect(card).toBeDefined();
    expect(card?.sourceQuestionId).toBe(q.id);
    expect(card?.pitfallNote).toContain('蒙对标记');
  });

  it('答对后追记「不确定」也能补入错题重刷池并生成记忆卡', async () => {
    const q = makeQuestion('q_guess_2');
    await db.questions.add(q);

    const { session } = await startSession({
      mode: 'practice',
      count: 1,
      policy: 'all-or-nothing',
      instantFeedback: true,
    });
    await recordAnswer({
      sessionId: session.id,
      questionId: q.id,
      selectedKeys: ['A'],
      uncertain: false,
    });
    expect(await db.wrongItems.get(`wi_${q.id}`)).toBeUndefined();

    const marked = await markAttemptUncertain(session.id, q.id);
    expect(marked.cardCreated).toBe(true);
    expect((await db.wrongItems.get(`wi_${q.id}`))?.status).toBe('open');
    expect(await db.cards.get(`cd_q_${q.id}`)).toBeDefined();
  });
});
