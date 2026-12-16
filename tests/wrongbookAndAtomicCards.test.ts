import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { db } from '@/db/db';
import {
  buildAtomicCardPrompt,
  distillAtomicCardOffline,
  parseAtomicCardJson,
  resolveCardView,
  splitRuleHighlights,
} from '@/domain/atomicCard';
import { buildDisplayOptions, mapOriginalKeysToDisplay } from '@/domain/optionShuffle';
import { questionSchema } from '@/schemas';
import {
  recordAnswer,
  resetWrongItemStatus,
  startSession,
  startWrongbookSession,
} from '@/useCases/practice';
import { createAtomicCardFromQuestion } from '@/useCases/review';

function sampleQuestion(id = 'q_civ_01') {
  return questionSchema.parse({
    id,
    subjectId: 'civil-law',
    type: 'single',
    stem: '甲某在未获乙某授权的情况下，持乙某加盖公章的空白合同书与善意且无过失的丙某签订买卖合同。关于该合同的效力，下列哪一选项是正确的？',
    options: [
      { key: 'A', text: '构成表见代理，合同直接对乙某发生效力', explain: '符合民法典第172条表见代理要件。' },
      { key: 'B', text: '构成狭义无权代理，合同效力待定', explain: '相对人善意无过失且有代理权外观，不应认定为狭义无权代理。' },
      { key: 'C', text: '合同当然无效', explain: '无权代理并非当然无效。' },
      { key: 'D', text: '合同可撤销', explain: '不属于意思表示瑕疵导致的可撤销情形。' },
    ],
    answerKeys: ['A'],
    analysis: '依据《民法典》第172条，行为人虽无代理权但相对人有理由相信其有代理权的，构成表见代理，代理行为有效。',
    tags: ['表见代理', '无权代理'],
    sourceIds: ['src_1'],
    status: 'active',
    reviewStatus: 'reviewed',
    createdAt: 1000,
    updatedAt: 1000,
  });
}

beforeEach(async () => {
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
  await Promise.all([
    db.questions.clear(),
    db.sessions.clear(),
    db.attempts.clear(),
    db.wrongItems.clear(),
    db.cards.clear(),
    db.settings.clear(),
  ]);
});

describe('错题重刷选项乱序与移出/重置机制', () => {
  it('选项乱序保证确定性且双向映射正确选项', () => {
    const q = sampleQuestion();
    const shuffled = buildDisplayOptions(q, true, 'ses_1:q_civ_01');
    expect(shuffled).toHaveLength(4);
    expect(shuffled.map((o) => o.displayKey)).toEqual(['A', 'B', 'C', 'D']);
    // 原始顺序已被打乱
    expect(shuffled.map((o) => o.originalKey)).not.toEqual(['A', 'B', 'C', 'D']);

    // 同一 seed 结果一致
    expect(buildDisplayOptions(q, true, 'ses_1:q_civ_01')).toEqual(shuffled);

    // 映射正确选项到展示字母
    const mapped = mapOriginalKeysToDisplay(['A'], shuffled);
    const matching = shuffled.find((o) => o.originalKey === 'A');
    expect(mapped).toEqual([matching?.displayKey]);
  });

  it('错题重刷连续答对 2 次自动标记已攻克，并支持手动重置回活跃错题池', async () => {
    const q = sampleQuestion();
    await db.questions.add(q);

    // 先答错一次进入错题池（同时验证自动生成原子化记忆卡）
    const s1 = await startSession({
      mode: 'practice',
      count: 1,
      policy: 'all-or-nothing',
      instantFeedback: true,
    });
    await recordAnswer({ sessionId: s1.session.id, questionId: q.id, selectedKeys: ['B'] });

    const wiAfterWrong = await db.wrongItems.get(`wi_${q.id}`);
    expect(wiAfterWrong?.status).toBe('open');
    expect(wiAfterWrong?.consecutiveCorrect).toBe(0);

    // 启动错题重刷模式（自动开启 shuffleOptions）
    const wb1 = await startWrongbookSession('all-or-nothing');
    expect(wb1.session.mode).toBe('wrongbook');
    expect(wb1.session.config.shuffleOptions).toBe(true);
    expect(wb1.session.questionIds).toEqual([q.id]);

    // 连续答对第 1 次：仍在池中
    await recordAnswer({ sessionId: wb1.session.id, questionId: q.id, selectedKeys: ['A'] });
    expect((await db.wrongItems.get(`wi_${q.id}`))?.status).toBe('open');
    expect((await db.wrongItems.get(`wi_${q.id}`))?.consecutiveCorrect).toBe(1);

    // 连续答对第 2 次：自动标记为 mastered
    const wb2 = await startWrongbookSession('all-or-nothing');
    await recordAnswer({ sessionId: wb2.session.id, questionId: q.id, selectedKeys: ['A'] });
    expect((await db.wrongItems.get(`wi_${q.id}`))?.status).toBe('mastered');
    expect((await db.wrongItems.get(`wi_${q.id}`))?.consecutiveCorrect).toBe(2);

    // 手动重置状态回活跃错题池
    await resetWrongItemStatus(`wi_${q.id}`);
    const resetWi = await db.wrongItems.get(`wi_${q.id}`);
    expect(resetWi?.status).toBe('open');
    expect(resetWi?.consecutiveCorrect).toBe(0);
  });
});

describe('原子化 SM-2 记忆卡片提炼与渲染工具', () => {
  it('本地提炼器遵守最小信息原则：不照抄甲某案例、不出现 A/B/C/D 选项且控制篇幅', () => {
    const q = sampleQuestion();
    const draft = distillAtomicCardOffline(q, ['B']);
    expect(draft.frontTitle.length).toBeLessThanOrEqual(50);
    expect(draft.frontTitle).not.toContain('甲某');
    expect(draft.backRule.length).toBeLessThanOrEqual(150);
    expect(draft.backRule).not.toMatch(/\bA\.\s|\bB\.\s/);
    expect(draft.pitfallNote.length).toBeLessThanOrEqual(60);
    expect(draft.tags.length).toBeGreaterThan(0);
  });

  it('Prompt 生成与 AI JSON 解析（含 Markdown 代码围栏）', () => {
    const q = sampleQuestion();
    const prompt = buildAtomicCardPrompt(q, ['B']);
    expect(prompt).toContain('最小信息原则');
    expect(prompt).toContain('表见代理');

    const rawAi = [
      '```json',
      JSON.stringify({
        frontTitle: '表见代理与狭义无权代理在法律后果上的核心区别是什么？',
        backRule: '1. 【表见代理】有效，由被代理人承担后果（《民法典》第172条）；2. 【狭义无权代理】效力待定。',
        pitfallNote: '相对人善意无过失且存在代理权外观时，勿误判为效力待定。',
        tags: ['民法', '表见代理'],
      }),
      '```',
    ].join('\n');

    const parsed = parseAtomicCardJson(rawAi);
    expect(parsed.frontTitle).toContain('表见代理');
    expect(parsed.tags).toEqual(['民法', '表见代理']);

    const highlights = splitRuleHighlights(parsed.backRule);
    expect(highlights.some((h) => h.strong && h.text === '表见代理')).toBe(true);
  });

  it('创建原子化记忆卡并正确回溯 sourceQuestionId', async () => {
    const q = sampleQuestion();
    await db.questions.add(q);
    const { card, created } = await createAtomicCardFromQuestion({
      question: q,
      userAnswer: ['B'],
    });
    expect(created).toBe(true);
    const view = resolveCardView(card);
    expect(view.sourceQuestionId).toBe(q.id);
    expect(view.pitfall.length).toBeGreaterThan(0);
  });
});
