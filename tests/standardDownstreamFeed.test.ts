import 'fake-indexeddb/auto';

import { afterEach, describe, expect, it } from 'vitest';

import { deleteDb, LawMateDB, openDb } from '@/db/db';
import { getCardLinkedQuestionId } from '@/db/repos/questionBanks';
import { updateAuditQueueStatus } from '@/db/repos/standards';
import { resolveCardView } from '@/domain/atomicCard';
import { hydrateRubricDisputesFromStandards } from '@/domain/rubric';
import { importBank, preflight } from '@/importers/questionBank';
import { importStandardPack, preflightStandardPack } from '@/importers/standardPack';
import {
  standardCardId,
  standardClozeCardId,
  type KnowledgeStandard,
  type SubjectiveRubric,
} from '@/schemas';
import { upsertCardsFromStandard, upsertCardsFromStandardPack } from '@/useCases/review';
import syntheticPack from './fixtures/synthetic-standard-pack.json';

const opened: LawMateDB[] = [];

function track(db: LawMateDB): LawMateDB {
  opened.push(db);
  return db;
}

afterEach(async () => {
  while (opened.length > 0) {
    await deleteDb(opened.pop()!);
  }
});

describe('Commit 2：导入器安检门、伴生题库校验、SM-2 双卡派生与主观题保守争议映射', () => {
  it('1. 混合导入（残缺题 + 旧法题 + 精确重复题 + AI 来源题）：preflight 附带 lawCoverageNote，audit_queue 无孤儿记录且重复导入不复活已处理项', async () => {
    const inst = track(new LawMateDB(`test-c2-import-${Date.now()}`));
    await openDb(inst);
    const now = 1_760_100_000_000;

    // 先写入一道既有题，用于验证精确重复题被跳过时不产生孤儿 audit_queue
    const baseBank = {
      spec: 'lawmate.questionbank',
      specVersion: 1,
      meta: { title: '既有基线题库', subjectCode: 'civil-law' },
      sources: [
        { id: 'src_exam_2024', kind: 'exam_system', title: '2024年法考真题' },
      ],
      questions: [
        {
          id: 'q_existing_1',
          subjectId: 'civil-law',
          type: 'single',
          stem: '关于民事法律行为的效力，下列哪一选项是正确的？',
          options: [
            { key: 'A', text: '无民事行为能力人实施的民事法律行为无效', explain: '' },
            { key: 'B', text: '无民事行为能力人实施的纯获利行为有效', explain: '' },
          ],
          answerKeys: ['A'],
          analysis: '根据民法典第144条，无民事行为能力人实施的民事法律行为无效。',
          sourceIds: ['src_exam_2024'],
        },
      ],
    };
    const r0 = await importBank(baseBank, { instance: inst, now });
    expect(r0.writtenCount).toBe(1);

    // 混合导入：1 题精确重复（跳过）+ 1 题残缺 & 旧法 + 1 题 AI 来源
    const mixedBank = {
      spec: 'lawmate.questionbank',
      specVersion: 1,
      meta: { title: '混合安检测试包', subjectCode: 'civil-law' },
      sources: [
        { id: 'src_exam_2024', kind: 'exam_system', title: '2024年法考真题' },
        { id: 'src_ai_1', kind: 'ai_generated', title: 'AI 模拟题' },
      ],
      questions: [
        {
          id: 'q_dup_should_skip',
          subjectId: 'civil-law',
          type: 'single',
          stem: '关于民事法律行为的效力，下列哪一选项是正确的？',
          options: [
            { key: 'A', text: '无民事行为能力人实施的民事法律行为无效', explain: '' },
            { key: 'B', text: '无民事行为能力人实施的纯获利行为有效', explain: '' },
          ],
          answerKeys: ['A'],
          analysis: '根据民法典第144条，无民事行为能力人实施的民事法律行为无效。',
          sourceIds: ['src_exam_2024'],
        },
        {
          id: 'q_mixed_bad',
          subjectId: 'civil-law',
          type: 'single',
          stem: '甲与乙订立买卖合同后，根据合同法规定乙应当',
          options: [
            { key: 'A', text: '按约定履行义务', explain: '' },
            { key: 'B', text: '任意解除合同', explain: '' },
          ],
          answerKeys: ['A'],
          analysis: '本题依据旧《合同法》分析。',
          sourceIds: ['src_exam_2024'],
        },
        {
          id: 'q_mixed_ai',
          subjectId: 'civil-law',
          type: 'single',
          stem: '关于表见代理的构成要件，下列哪一选项是正确的？',
          options: [
            { key: 'A', text: '相对人须为善意且无过失', explain: '' },
            { key: 'B', text: '无须存在权利外观', explain: '' },
          ],
          answerKeys: ['A'],
          analysis: 'AI 生成解析：表见代理要求相对人善意无过失。',
          sourceIds: ['src_ai_1'],
        },
      ],
    };

    const pre = preflight(mixedBank, { ids: new Map(), hashes: new Set() });
    expect(pre.lawCoverageNote).toContain('lv-criminal-law');
    expect(pre.lawCoverageNote).toContain('2020-12-26');
    expect(pre.auditSummary.totalFindings).toBeGreaterThan(0);

    const res = await importBank(mixedBank, { instance: inst, now: now + 1000 });
    expect(res.writtenCount).toBe(2); // q_dup_should_skip 被跳过

    // 确认 AI 题强制 reviewStatus = 'draft'
    const aiRow = await inst.questions.get('q_mixed_ai');
    expect(aiRow?.reviewStatus).toBe('draft');
    expect(aiRow?.status).toBe('active');

    // 确认 audit_queue 中不存在孤儿 questionId（绝不包含被跳过的 q_dup_should_skip）
    const queueRows = await inst.audit_queue.toArray();
    const allQIds = new Set((await inst.questions.toArray()).map((q) => q.id));
    expect(queueRows.length).toBeGreaterThan(0);
    expect(queueRows.every((row) => allQIds.has(row.questionId))).toBe(true);
    expect(queueRows.some((row) => row.questionId === 'q_dup_should_skip')).toBe(false);
    expect(queueRows.some((row) => row.id === 'q_mixed_bad::TRUNCATED_OR_INCOMPLETE')).toBe(true);
    expect(queueRows.some((row) => row.id === 'q_mixed_bad::STALE_LAW_VERSION')).toBe(true);
    expect(queueRows.some((row) => row.id === 'q_mixed_ai::AI_ORIGIN_ISOLATION')).toBe(true);

    // 人工将 q_mixed_bad::STALE_LAW_VERSION 标记为 resolved，再以 overwrite 重导同哈希内容：绝不复活
    await updateAuditQueueStatus('q_mixed_bad::STALE_LAW_VERSION', 'resolved', { now: now + 2000 }, inst);
    await importBank(
      {
        ...mixedBank,
        questions: [
          {
            ...mixedBank.questions[1],
            // 改一字 note 不影响 contentHash（contentHash 只算 stem/options/answerKeys）
            note: '仅补充备注',
          },
        ],
      },
      { instance: inst, policy: 'overwrite', now: now + 3000 },
    );
    expect((await inst.audit_queue.get('q_mixed_bad::STALE_LAW_VERSION'))?.status).toBe('resolved');
  });

  it('2. standardPack.ts 伴生题库含悬空 standardIds 时在预检阶段明确告警，不静默吞掉', () => {
    const packWithCompanion = {
      ...syntheticPack,
      companionBank: {
        spec: 'lawmate.questionbank',
        specVersion: 1,
        meta: { title: '合成伴生题库', subjectCode: 'criminal-law' },
        sources: [],
        questions: [
          {
            id: 'q_comp_ok',
            standardIds: ['std_test_zdfw_01', 'std_local_already_exists'],
          },
          {
            id: 'q_comp_dangling',
            standardIds: ['std_test_zdfw_01', 'std_ghost_404'],
          },
        ],
      },
    };

    const report = preflightStandardPack(packWithCompanion, {
      existingStandardIds: new Set(['std_local_already_exists']),
    });
    expect(report.ok).toBe(true);
    expect(report.hasCompanionBank).toBe(true);
    expect(report.danglingCompanionStandardRefs).toEqual([
      {
        questionIndex: 1,
        questionId: 'q_comp_dangling',
        standardIds: ['std_ghost_404'],
      },
    ]);
    expect(report.warnings.some((w) => w.includes('std_ghost_404'))).toBe(true);
  });

  it('3. upsertCardsFromStandard 幂等派生标准+Cloze双卡，重复刷新完整保留 SM-2 调度进度且 refType=standard 兼容既有消费点', async () => {
    const inst = track(new LawMateDB(`test-c2-cards-${Date.now()}`));
    await openDb(inst);
    const now = 1_760_200_000_000;

    const pre = preflightStandardPack(syntheticPack, { now });
    await importStandardPack(pre, inst);

    // 按 packId 批量派生：std_test_zdfw_01 含 frontTitle + clozeFront（2张），std_test_zdfw_02 含 frontTitle（1张）→ 共 3 张
    const first = await upsertCardsFromStandardPack('pack_synthetic_test_only_v1', {
      instance: inst,
      now,
    });
    expect(first.created).toBe(3);
    expect(first.updated).toBe(0);

    const stdCardId = standardCardId('std_test_zdfw_01');
    const clozeCardId = standardClozeCardId('std_test_zdfw_01');
    const stdCard = await inst.cards.get(stdCardId);
    const clozeCard = await inst.cards.get(clozeCardId);
    expect(stdCard?.cardType).toBe('standard');
    expect(stdCard?.refType).toBe('standard');
    expect(stdCard?.refId).toBe('std_test_zdfw_01');
    expect(clozeCard?.cardType).toBe('cloze');
    expect(clozeCard?.refType).toBe('standard');
    expect(clozeCard?.contrastNote).toContain('一般防卫 vs 特殊防卫');

    // 验证既有消费点对 refType: 'standard' 的兼容性：不被误认作原题卡
    expect(getCardLinkedQuestionId(stdCard!)).toBeNull();
    expect(resolveCardView(stdCard!).sourceQuestionId).toBeNull();
    expect(resolveCardView(clozeCard!).cardType).toBe('cloze');

    // 模拟用户已复习多轮并产生 SM-2 调度进度
    await inst.cards.update(stdCardId, {
      state: 'review',
      reps: 5,
      lapses: 1,
      ease: 2.2,
      intervalDays: 14,
      dueAt: now + 14 * 86_400_000,
      lastReviewedAt: now + 1000,
    });

    // 更新标准卡内容后再次派生：内容刷新，但调度进度 100% 保留
    const updatedStandard: KnowledgeStandard = {
      ...pre.standards[0]!,
      flashcardSeed: {
        ...pre.standards[0]!.flashcardSeed!,
        backRule: '更新后的核心规范文本（验证覆盖正文不丢进度）。',
      },
    };
    const second = await upsertCardsFromStandard(updatedStandard, {
      instance: inst,
      now: now + 5000,
    });
    expect(second.created).toBe(0);
    expect(second.updated).toBe(2);

    const after = await inst.cards.get(stdCardId);
    expect(after?.backRule).toBe('更新后的核心规范文本（验证覆盖正文不丢进度）。');
    expect(after?.state).toBe('review');
    expect(after?.reps).toBe(5);
    expect(after?.lapses).toBe(1);
    expect(after?.ease).toBe(2.2);
    expect(after?.intervalDays).toBe(14);
    expect(after?.dueAt).toBe(now + 14 * 86_400_000);
    expect(after?.lastReviewedAt).toBe(now + 1000);
  });

  it('4. hydrateRubricDisputesFromStandards 仅作用于显式绑定采分点，不污染纯法条点、不覆盖既有手工争议', () => {
    const pre = preflightStandardPack(syntheticPack);
    const stdWithDispute = pre.standards[0]!;

    const rubric: SubjectiveRubric = {
      maxScore: 10,
      points: [
        {
          id: 'p_basis_statute',
          dimension: 'basis',
          label: '援引《刑法》第20条第3款',
          maxScore: 3,
          lossReason: '未援引法条',
          keywords: [],
          disputed: null,
        },
        {
          id: 'p_conclusion_target',
          dimension: 'conclusion',
          label: '认定甲的行为构成特殊防卫',
          maxScore: 4,
          lossReason: '结论错误',
          keywords: [],
          disputed: null,
        },
        {
          id: 'p_analysis_manual',
          dimension: 'analysis',
          label: '结合案情分析防卫限度',
          maxScore: 3,
          lossReason: '未结合案情',
          keywords: [],
          disputed: {
            note: '手工维护的既有争议说明',
            alternatives: [{ label: '手工替代观点', credit: 'partial' }],
          },
        },
      ],
    };

    // 显式只绑定 p_conclusion_target 与 p_analysis_manual（不绑定纯法条点 p_basis_statute）
    const res = hydrateRubricDisputesFromStandards(rubric, [stdWithDispute], {
      pointStandardBindings: {
        p_conclusion_target: ['std_test_zdfw_01'],
        p_analysis_manual: ['std_test_zdfw_01'],
      },
    });

    expect(res.hydratedPointIds).toEqual(['p_conclusion_target']);
    expect(res.skippedExistingPointIds).toEqual(['p_analysis_manual']);
    expect(res.questionLevelHints).toEqual([]);

    const basisPt = res.rubric.points.find((p) => p.id === 'p_basis_statute');
    const targetPt = res.rubric.points.find((p) => p.id === 'p_conclusion_target');
    const manualPt = res.rubric.points.find((p) => p.id === 'p_analysis_manual');

    // 纯法条点绝不被污染
    expect(basisPt?.disputed).toBeNull();
    // 显式绑定且原本为 null 的点被正确注入替代口径
    expect(targetPt?.disputed?.alternatives).toHaveLength(2);
    // 手工维护的争议绝不被覆盖
    expect(manualPt?.disputed?.note).toBe('手工维护的既有争议说明');

    // 若未传入任何 point 绑定，则不改动任何采分点，仅返回题级提示
    const unboundRes = hydrateRubricDisputesFromStandards(rubric, [stdWithDispute]);
    expect(unboundRes.hydratedPointIds).toEqual([]);
    expect(unboundRes.rubric.points.find((p) => p.id === 'p_conclusion_target')?.disputed).toBeNull();
    expect(unboundRes.questionLevelHints).toHaveLength(1);
    expect(unboundRes.questionLevelHints[0]?.standardId).toBe('std_test_zdfw_01');
  });
});
