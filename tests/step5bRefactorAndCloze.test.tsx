import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { db } from '@/db/db';
import {
  ATOMIC_CARD_SYSTEM_PROMPT,
  parseAtomicCardJson,
  shouldRecommendAiDistill,
} from '@/domain/atomicCard';
import { BUILT_IN_CLOZE_PERIOD_SEEDS } from '@/domain/clozeSeeds';
import ReviewHub from '@/pages/ReviewHub';
import type { Card as CardRow } from '@/schemas';
import {
  applyLegacyCardRefactor,
  dryRunRefactorLegacyCard,
  importBuiltInClozeCards,
  revertLegacyCardRefactor,
} from '@/useCases/review';

function makeLegacyCard(id: string, idx: number): CardRow {
  return {
    id,
    refType: 'knowledge',
    refId: id,
    subjectId: 'criminal-law',
    front: `第 ${idx} 题：甲深夜潜入乙家中盗窃，被乙发现后甲为抗拒抓捕当场使用暴力致乙轻伤。下列关于甲行为定性的说法哪一项是正确的？\nA. 盗窃罪与故意伤害罪并罚\nB. 转化型抢劫罪\nC. 抢夺罪\nD. 侵占罪`,
    back: 'A. 错误\nB. 正确，依据《刑法》第269条构成转化型抢劫罪。',
    cardType: 'standard',
    needsRefactor: true,
    sourceQuestionId: null,
    tags: ['刑法'],
    state: 'review',
    dueAt: Date.now() - 1000,
    intervalDays: 6,
    ease: 2.35,
    reps: 4,
    lapses: 1,
    lastReviewedAt: Date.now() - 86_400_000,
    suspendedReason: '',
    createdAt: 1000,
    updatedAt: 1000,
  };
}

beforeEach(async () => {
  await db.open();
  await Promise.all([
    db.cards.clear(),
    db.reviewLogs.clear(),
    db.wrongItems.clear(),
    db.questions.clear(),
  ]);
});

afterEach(async () => {
  cleanup();
  await Promise.all([
    db.cards.clear(),
    db.reviewLogs.clear(),
    db.wrongItems.clear(),
    db.questions.clear(),
  ]);
});

describe('Step 5B：AI 制卡 Prompt/JSON 校验、旧卡干跑重构与回退、Cloze 法条效力标注', () => {
  it('AI 制卡 Prompt 含 lawRef 与反编造约束；JSON 解析自动剥离围栏并在残缺时拒绝写入', () => {
    expect(ATOMIC_CARD_SYSTEM_PROMPT).toContain('lawRef');
    expect(ATOMIC_CARD_SYSTEM_PROMPT).toContain('待核实');

    const fenced = '```json\n{"frontTitle":"表见代理的核心构成要件？","backRule":"1. 【无权代理】；2. 相对人有理由相信有代理权。","pitfallNote":"勿与狭义无权代理混淆","tags":["民法"],"lawRef":"《民法典》第172条（现行有效）"}\n```';
    const parsed = parseAtomicCardJson(fenced);
    expect(parsed.frontTitle).toBe('表见代理的核心构成要件？');
    expect(parsed.lawRef).toBe('《民法典》第172条（现行有效）');

    // 未填 lawRef 时自动兜底为「待核实」
    const noLawRef = parseAtomicCardJson(
      JSON.stringify({ frontTitle: '设问', backRule: '核心规则' }),
    );
    expect(noLawRef.lawRef).toBe('待核实');

    // 缺少必填字段或非法 JSON 必须抛错，绝不静默写入残缺卡片
    expect(() => parseAtomicCardJson('not-json')).toThrow(/JSON 解析失败/);
    expect(() => parseAtomicCardJson('{"frontTitle":"只有正面"}')).toThrow(/缺少 backRule/);

    // 按需触发建议：高频错题（>=2）或蒙题（isUncertain）
    expect(shouldRecommendAiDistill({ wrongCount: 1, isUncertain: false })).toBe(false);
    expect(shouldRecommendAiDistill({ wrongCount: 2, isUncertain: false })).toBe(true);
    expect(shouldRecommendAiDistill({ wrongCount: 1, isUncertain: true })).toBe(true);
  });

  it('旧卡干跑不写库，应用时保留 legacySnapshot 与 SM-2 进度，支持一键回退原件', async () => {
    const legacy = makeLegacyCard('cd_legacy_1', 1);
    await db.cards.add(legacy);

    // 1. 干跑不改数据库
    const preview = await dryRunRefactorLegacyCard(legacy);
    expect(preview.frontTitle.length).toBeGreaterThan(0);
    expect(preview.frontTitle.length).toBeLessThanOrEqual(50);
    const unchanged = await db.cards.get('cd_legacy_1');
    expect(unchanged?.needsRefactor).toBe(true);
    expect(unchanged?.legacySnapshot).toBeUndefined();

    // 2. 应用重构 -> 保存 legacySnapshot、清 needsRefactor、保留 SM-2 进度
    const applied = await applyLegacyCardRefactor('cd_legacy_1', preview, 5000);
    expect(applied.needsRefactor).toBe(false);
    expect(applied.legacySnapshot?.front).toBe(legacy.front);
    expect(applied.legacySnapshot?.back).toBe(legacy.back);
    expect(applied.reps).toBe(4);
    expect(applied.intervalDays).toBe(6);
    expect(applied.ease).toBe(2.35);

    // 3. 一键回退 -> 完整恢复原文且保留 SM-2 进度
    const reverted = await revertLegacyCardRefactor('cd_legacy_1', 6000);
    expect(reverted.needsRefactor).toBe(true);
    expect(reverted.front).toBe(legacy.front);
    expect(reverted.back).toBe(legacy.back);
    expect(reverted.legacySnapshot).toBeUndefined();
    expect(reverted.reps).toBe(4);
    expect(reverted.intervalDays).toBe(6);
  });

  it('ReviewHub 旧卡干跑抽屉限制单批最多 5 张、并排预览后确认应用，卡片库可一键回退', async () => {
    // 放入 6 张待清洗旧卡，验证默认只勾选前 5 张且第 6 张被上限拦截
    const cards = Array.from({ length: 6 }, (_, i) => makeLegacyCard(`cd_old_${i + 1}`, i + 1));
    await db.cards.bulkAdd(cards);

    render(
      <MemoryRouter initialEntries={['/review']}>
        <ReviewHub />
      </MemoryRouter>,
    );

    const openBtn = await screen.findByRole('button', { name: /重构待清洗旧卡（6 张）/ });
    fireEvent.click(openBtn);

    expect(await screen.findByText(/已选 5 \/ 5 张/)).toBeTruthy();

    // 点击开始抽样干跑（5 张）
    fireEvent.click(screen.getByRole('button', { name: /开始抽样干跑（5 张）/ }));

    // 出现并排预览后点击「应用已勾选（5 张）」
    const applyBtn = await screen.findByRole('button', { name: /应用已勾选（5 张）/ });
    fireEvent.click(applyBtn);

    await waitFor(async () => {
      const all = await db.cards.toArray();
      const refactored = all.filter((c) => c.needsRefactor === false && Boolean(c.legacySnapshot));
      expect(refactored).toHaveLength(5);
    });

    // 进入卡片库可以看到 5 个「回退旧版」按钮并一键回退
    fireEvent.click(screen.getByRole('button', { name: /卡片库/ }));
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: '回退旧版' })).toHaveLength(5);
    });
    const revertBtns = screen.getAllByRole('button', { name: '回退旧版' });
    fireEvent.click(revertBtns[0]!);

    await waitFor(async () => {
      const all = await db.cards.toArray();
      const stillLegacy = all.filter((c) => c.needsRefactor === true);
      expect(stillLegacy.length).toBe(2);
    });
  });

  it('30 组 Cloze 种子卡全部标注 lawSource 与 effectiveStatus，导入落库完整保留', async () => {
    expect(BUILT_IN_CLOZE_PERIOD_SEEDS).toHaveLength(30);
    for (const seed of BUILT_IN_CLOZE_PERIOD_SEEDS) {
      expect(seed.lawSource.trim().length).toBeGreaterThan(4);
      expect(['现行有效', '待人工核对']).toContain(seed.effectiveStatus);
    }

    await importBuiltInClozeCards(1000);
    const c1 = await db.cards.get('cd_cloze_period_01');
    expect(c1?.lawSource).toContain('《中华人民共和国民法典》');
    expect(c1?.effectiveStatus).toBe('现行有效');

    const c26 = await db.cards.get('cd_cloze_period_26');
    expect(c26?.effectiveStatus).toBe('待人工核对');
  });
});
