import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { db } from '@/db/db';
import { importBank } from '@/importers/questionBank';
import ReviewHub from '@/pages/ReviewHub';
import {
  QUESTION_BANK_SPEC,
  QUESTION_BANK_SPEC_VERSION,
  type Card as CardRow,
} from '@/schemas';
import {
  recordAnswer,
  resetWrongItemStatus,
  startSession,
  startWrongbookSession,
} from '@/useCases/practice';
import { createAtomicCardFromQuestion } from '@/useCases/review';

function makeBank(title: string, idPrefix: string, subjectId = 'civil-law') {
  return {
    spec: QUESTION_BANK_SPEC,
    specVersion: QUESTION_BANK_SPEC_VERSION,
    meta: { title },
    sources: [
      { id: `src_${idPrefix}`, kind: 'textbook', title: `${title}来源`, reliability: 4 },
    ],
    questions: [
      {
        id: `q_${idPrefix}_1`,
        subjectId,
        type: 'single',
        stem: `${title} 题目一题干`,
        options: [
          { key: 'A', text: '选项一' },
          { key: 'B', text: '选项二' },
          { key: 'C', text: '选项三' },
          { key: 'D', text: '选项四' },
        ],
        answerKeys: ['A'],
        analysis: '《民法典》第143条规定民事法律行为有效要件。',
        sourceIds: [`src_${idPrefix}`],
      },
      {
        id: `q_${idPrefix}_2`,
        subjectId,
        type: 'single',
        stem: `${title} 题目二题干`,
        options: [
          { key: 'A', text: '选项甲' },
          { key: 'B', text: '选项乙' },
          { key: 'C', text: '选项丙' },
          { key: 'D', text: '选项丁' },
        ],
        answerKeys: ['B'],
        analysis: '《民法典》第172条规定表见代理。',
        sourceIds: [`src_${idPrefix}`],
      },
    ],
  };
}

beforeEach(async () => {
  window.localStorage.setItem('lawmate.clozeSeedsBootstrapped', '1');
  await db.open();
  await Promise.all([
    db.question_banks.clear(),
    db.questions.clear(),
    db.sources.clear(),
    db.importBatches.clear(),
    db.cards.clear(),
    db.reviewLogs.clear(),
    db.wrongItems.clear(),
    db.sessions.clear(),
    db.attempts.clear(),
  ]);
});

afterEach(async () => {
  cleanup();
  await Promise.all([
    db.question_banks.clear(),
    db.questions.clear(),
    db.sources.clear(),
    db.importBatches.clear(),
    db.cards.clear(),
    db.reviewLogs.clear(),
    db.wrongItems.clear(),
    db.sessions.clear(),
    db.attempts.clear(),
  ]);
});

describe('Step 5A：错题重刷池过滤/攻克/重置 与 原子化/旧卡双轨 SM-2 渲染', () => {
  it('答错与蒙题入池、按 bankId 过滤开启乱序重刷、连对 2 次自动攻克并支持手动重置', async () => {
    const bankA = await importBank(makeBank('民法错题测试', 'wbA', 'civil-law'), { now: 1000 });
    const bankB = await importBank(makeBank('刑法错题测试', 'wbB', 'criminal-law'), { now: 2000 });

    const { session: initSes } = await startSession({
      mode: 'practice',
      questionIds: ['q_wbA_1', 'q_wbA_2', 'q_wbB_1'],
      count: 3,
      policy: 'all-or-nothing',
      instantFeedback: true,
    });

    // q_wbA_1 答错 -> 入池
    await recordAnswer({ sessionId: initSes.id, questionId: 'q_wbA_1', selectedKeys: ['B'] });
    // q_wbA_2 答对但勾选「不确定」 -> 依然入池且 isUncertain = true
    await recordAnswer({
      sessionId: initSes.id,
      questionId: 'q_wbA_2',
      selectedKeys: ['B'],
      uncertain: true,
    });
    // q_wbB_1 答错 -> 入池
    await recordAnswer({ sessionId: initSes.id, questionId: 'q_wbB_1', selectedKeys: ['C'] });

    const qA2 = await db.questions.get('q_wbA_2');
    expect(qA2?.isUncertain).toBe(true);
    expect(qA2?.consecutiveCorrect).toBe(0);

    // 按 bankA 过滤开启错题重刷 -> 仅包含 bankA 的 2 题，且开启 shuffleOptions
    const { session: wbSes } = await startWrongbookSession('all-or-nothing', {
      bankId: bankA.bankId!,
    });
    expect(wbSes.config.shuffleOptions).toBe(true);
    expect(wbSes.questionIds.sort()).toEqual(['q_wbA_1', 'q_wbA_2']);
    expect(wbSes.questionIds).not.toContain('q_wbB_1');

    // 对 q_wbA_1 连续独立答对 2 次 -> 自动标记 mastered
    await recordAnswer({ sessionId: wbSes.id, questionId: 'q_wbA_1', selectedKeys: ['A'] });
    expect((await db.wrongItems.get('wi_q_wbA_1'))?.status).toBe('open');
    expect((await db.wrongItems.get('wi_q_wbA_1'))?.consecutiveCorrect).toBe(1);

    const { session: wbSes2 } = await startWrongbookSession('all-or-nothing', {
      bankId: bankA.bankId!,
    });
    await recordAnswer({ sessionId: wbSes2.id, questionId: 'q_wbA_1', selectedKeys: ['A'] });
    expect((await db.wrongItems.get('wi_q_wbA_1'))?.status).toBe('mastered');

    // 手动重置后恢复 open 且连对归零
    await resetWrongItemStatus('wi_q_wbA_1');
    expect((await db.wrongItems.get('wi_q_wbA_1'))?.status).toBe('open');
    expect((await db.wrongItems.get('wi_q_wbA_1'))?.consecutiveCorrect).toBe(0);
    expect((await db.questions.get('q_wbA_1'))?.consecutiveCorrect).toBe(0);
    expect(bankB.bankId).toBeTruthy();
  });

  it('原子化新卡展示查看关联原题并在评分后写入完整 reviewLogs；原题被删时降级提示不报错', async () => {
    await importBank(makeBank('民法原子卡测试', 'ac1', 'civil-law'), { now: 1000 });
    const q1 = (await db.questions.get('q_ac1_1'))!;
    const { card } = await createAtomicCardFromQuestion({ question: q1, now: 2000 });

    render(
      <MemoryRouter initialEntries={['/review']}>
        <ReviewHub />
      </MemoryRouter>,
    );

    // 正面展示精炼设问，点击翻面并等待翻面状态稳定
    const frontBtn = await screen.findByRole('button', { name: new RegExp(card.frontTitle!.slice(0, 8)) });
    await waitFor(() => expect(document.querySelector('[data-flipped]')).toBeTruthy());
    fireEvent.click(frontBtn);
    await waitFor(() => expect(document.querySelector('[data-flipped="true"]')).toBeTruthy());

    // 背面存在「查看关联原题」按钮，点击打开抽屉看到原题干
    const sourceBtn = await screen.findByRole('button', { name: '查看关联原题' });
    fireEvent.click(sourceBtn);
    expect(await screen.findByText(/民法原子卡测试 题目一题干/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '返回记忆卡' }));

    // 评分「良好」 -> 写入 reviewLogs（含 cardId/rating/state/elapsedDays/scheduledDays/reviewedAt）
    fireEvent.click(screen.getByRole('button', { name: /良好/ }));
    await waitFor(
      async () => {
        const logs = await db.reviewLogs.where('cardId').equals(card.id).toArray();
        expect(logs).toHaveLength(1);
        expect(logs[0]?.rating).toBe(2);
        expect(logs[0]?.state).toBe('new');
        expect(typeof logs[0]?.elapsedDays).toBe('number');
        expect(typeof logs[0]?.scheduledDays).toBe('number');
        expect(typeof logs[0]?.reviewedAt).toBe('number');
      },
      { timeout: 3000 },
    );

    // 若原题被删除且卡片变为到期，背面自动降级为「关联原题已移除」而非报错
    await db.questions.delete('q_ac1_1');
    await db.cards.update(card.id, { dueAt: Date.now() - 1000 });
    cleanup();

    render(
      <MemoryRouter initialEntries={['/review']}>
        <ReviewHub />
      </MemoryRouter>,
    );
    const frontBtn2 = await screen.findByRole('button', { name: new RegExp(card.frontTitle!.slice(0, 8)) });
    fireEvent.click(frontBtn2);
    expect(await screen.findByText('关联原题已移除')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '查看关联原题' })).toBeNull();
  });

  it('历史遗留旧卡（needsRefactor: true）展示「待重构」标签与完整降级阅读，且已攻克错题全清零时仍可切换重置', async () => {
    const legacyCard: CardRow = {
      id: 'cd_legacy_long',
      refType: 'knowledge',
      refId: 'cd_legacy_long',
      subjectId: 'criminal-law',
      front:
        '甲深夜潜入乙家中盗窃，被乙发现后甲为抗拒抓捕当场使用暴力致乙轻伤。下列关于甲行为定性的说法哪一项是正确的？\nA. 盗窃罪与故意伤害罪并罚\nB. 转化型抢劫罪\nC. 抢夺罪\nD. 侵占罪',
      back: 'A. 错误\nB. 正确，依据《刑法》第269条构成转化型抢劫罪。',
      cardType: 'standard',
      needsRefactor: true,
      sourceQuestionId: null,
      tags: [],
      state: 'new',
      dueAt: Date.now() - 1000,
      intervalDays: 0,
      ease: 2.5,
      reps: 0,
      lapses: 0,
      lastReviewedAt: null,
      suspendedReason: '',
      createdAt: 1000,
      updatedAt: 1000,
    };
    await db.cards.add(legacyCard);

    render(
      <MemoryRouter initialEntries={['/review']}>
        <ReviewHub />
      </MemoryRouter>,
    );

    expect(await screen.findByText('待重构')).toBeTruthy();
    expect(screen.getByText(/甲深夜潜入乙家中盗窃/)).toBeTruthy();
    expect(screen.getByText(/B\. 转化型抢劫罪/)).toBeTruthy();

    // 放入 1 条已攻克错题（活跃错题为 0），验证仍可切到「已攻克」并手动重置
    await db.wrongItems.add({
      id: 'wi_mastered_only',
      questionId: 'q_m_1',
      subjectId: 'civil-law',
      knowledgeIds: [],
      wrongCount: 1,
      consecutiveCorrect: 2,
      firstWrongAt: 1000,
      lastWrongAt: 1000,
      status: 'mastered',
      note: '',
    });

    fireEvent.click(screen.getByRole('tab', { name: /错题本/ }));
    const masteredTab = await screen.findByRole('tab', { name: /已攻克 \(1\)/ });
    fireEvent.click(masteredTab);

    const resetBtn = await screen.findByRole('button', { name: '重置为待攻克' });
    fireEvent.click(resetBtn);

    await waitFor(async () => {
      const updated = await db.wrongItems.get('wi_mastered_only');
      expect(updated?.status).toBe('open');
      expect(updated?.consecutiveCorrect).toBe(0);
    });
  });
});
