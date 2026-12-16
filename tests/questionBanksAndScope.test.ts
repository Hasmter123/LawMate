import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { db, LawMateDB } from '@/db/db';
import {
  deleteQuestionBankCascade,
  listQuestionBanksWithStats,
  renameQuestionBank,
} from '@/db/repos/questionBanks';
import { STORE_SCHEMA_V3 } from '@/db/storeSchema';
import {
  getHiddenBuiltInFiles,
  hideBuiltInFile,
  restoreAllBuiltInFiles,
} from '@/domain/hiddenBuiltInBanks';
import { pickQuestions } from '@/domain/selection';
import { importBank } from '@/importers/questionBank';
import {
  LEGACY_DEFAULT_BANK_ID,
  LEGACY_DEFAULT_BANK_NAME,
  QUESTION_BANK_SPEC,
  QUESTION_BANK_SPEC_VERSION,
  questionSchema,
} from '@/schemas';
import { createAtomicCardFromQuestion } from '@/useCases/review';

function makeRawBank(title: string, idPrefix: string, subjectId = 'civil-law') {
  return {
    spec: QUESTION_BANK_SPEC,
    specVersion: QUESTION_BANK_SPEC_VERSION,
    meta: { title },
    sources: [
      {
        id: `src_${idPrefix}`,
        kind: 'textbook',
        title: `${title} 来源`,
        reliability: 4,
      },
    ],
    questions: [
      {
        id: `q_${idPrefix}_1`,
        subjectId,
        type: 'single',
        stem: `${title} 第一题题干`,
        options: [
          { key: 'A', text: '选项甲' },
          { key: 'B', text: '选项乙' },
        ],
        answerKeys: ['A'],
        analysis: '民法典第143条规定民事法律行为有效条件。',
        sourceIds: [`src_${idPrefix}`],
      },
      {
        id: `q_${idPrefix}_2`,
        subjectId,
        type: 'single',
        stem: `${title} 第二题题干`,
        options: [
          { key: 'A', text: '选项丙' },
          { key: 'B', text: '选项丁' },
        ],
        answerKeys: ['B'],
        analysis: '民法典第172条规定表见代理。',
        sourceIds: [`src_${idPrefix}`],
      },
    ],
  };
}

beforeEach(async () => {
  await db.open();
  await Promise.all([
    db.question_banks.clear(),
    db.questions.clear(),
    db.sources.clear(),
    db.importBatches.clear(),
    db.cards.clear(),
    db.reviewLogs.clear(),
    db.wrongItems.clear(),
  ]);
});

afterEach(async () => {
  await Promise.all([
    db.question_banks.clear(),
    db.questions.clear(),
    db.sources.clear(),
    db.importBatches.clear(),
    db.cards.clear(),
    db.reviewLogs.clear(),
    db.wrongItems.clear(),
  ]);
});

describe('IndexedDB v4 迁移与本地题库管理', () => {
  it('v3 升级到 v4 自动创建 legacy_default 并将存量无 bankId 题目归入历史默认题库', async () => {
    const dbName = `test-migrate-v4-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const oldDb = new Dexie(dbName);
    oldDb.version(3).stores(STORE_SCHEMA_V3);
    await oldDb.open();

    const legacyQ = questionSchema.parse({
      id: 'q_legacy_1',
      subjectId: 'criminal-law',
      type: 'single',
      stem: '存量老题',
      options: [
        { key: 'A', text: '甲' },
        { key: 'B', text: '乙' },
      ],
      answerKeys: ['A'],
      sourceIds: ['src_old'],
      status: 'active',
      reviewStatus: 'reviewed',
      createdAt: 1700000000000,
      updatedAt: 1700000000000,
    });
    await oldDb.table('questions').add(legacyQ);
    oldDb.close();

    const upgraded = new LawMateDB(dbName);
    try {
      await upgraded.open();
      const bank = await upgraded.question_banks.get(LEGACY_DEFAULT_BANK_ID);
      expect(bank).toBeDefined();
      expect(bank?.name).toBe(LEGACY_DEFAULT_BANK_NAME);
      expect(bank?.questionCount).toBe(1);
      expect(bank?.category).toBe('刑法');

      const migratedQ = await upgraded.questions.get('q_legacy_1');
      expect(migratedQ?.bankId).toBe(LEGACY_DEFAULT_BANK_ID);
    } finally {
      await upgraded.delete();
    }
  });

  it('导入题库自动登记 question_banks、按 importedAt 倒序展示并支持重命名与范围筛选', async () => {
    const first = await importBank(makeRawBank('民法总则专项', 'm1', 'civil-law'), {
      fileName: '民法总则.json',
      now: 1000,
    });
    const second = await importBank(makeRawBank('刑法分则专项', 'x1', 'criminal-law'), {
      fileName: '刑法分则.json',
      now: 2000,
    });
    expect(first.bankId).toBeTruthy();
    expect(second.bankId).toBeTruthy();

    // 标记第一题为已刷过
    await db.questions.update('q_x1_1', {
      stats: { attempts: 1, correct: 1, lastAnsweredAt: 2500 },
    });

    const list = await listQuestionBanksWithStats();
    expect(list).toHaveLength(2);
    expect(list[0]?.id).toBe(second.bankId);
    expect(list[0]?.name).toBe('刑法分则');
    expect(list[0]?.attemptedCount).toBe(1);
    expect(list[1]?.id).toBe(first.bankId);

    await renameQuestionBank(second.bankId!, '刑法高频真题');
    const renamed = await db.question_banks.get(second.bankId!);
    expect(renamed?.name).toBe('刑法高频真题');

    // 刷题范围筛选：仅最新题库 + 仅练未刷新题
    const allQs = await db.questions.toArray();
    const picked = pickQuestions(
      allQs,
      { bankIds: [second.bankId!], unattemptedOnly: true },
      10,
    );
    expect(picked.picked.map((q) => q.id)).toEqual(['q_x1_2']);
  });

  it('级联删除题库：unlink 保留记忆卡但解除原题关联；delete 同步清理关联记忆卡', async () => {
    const bankA = await importBank(makeRawBank('题库A', 'a1', 'civil-law'), {
      fileName: '题库A.json',
      now: 1000,
    });
    const bankB = await importBank(makeRawBank('题库B', 'b1', 'criminal-law'), {
      fileName: '题库B.json',
      now: 2000,
    });

    const qa1 = (await db.questions.get('q_a1_1'))!;
    const qb1 = (await db.questions.get('q_b1_1'))!;
    const cardA = await createAtomicCardFromQuestion({ question: qa1 });
    const cardB = await createAtomicCardFromQuestion({ question: qb1 });

    // 删除题库 A（保留记忆卡但解除原题关联）
    const resUnlink = await deleteQuestionBankCascade(bankA.bankId!, 'unlink');
    expect(resUnlink.deletedQuestions).toBe(2);
    expect(resUnlink.affectedCards).toBe(1);
    expect(await db.question_banks.get(bankA.bankId!)).toBeUndefined();
    expect(await db.questions.get('q_a1_1')).toBeUndefined();

    const keptCardA = await db.cards.get(cardA.card.id);
    expect(keptCardA).toBeDefined();
    expect(keptCardA?.sourceQuestionId).toBeNull();
    expect(keptCardA?.refType).toBe('knowledge');

    // 删除题库 B（同步清理关联记忆卡）
    const resDelete = await deleteQuestionBankCascade(bankB.bankId!, 'delete');
    expect(resDelete.deletedQuestions).toBe(2);
    expect(resDelete.affectedCards).toBe(1);
    expect(await db.cards.get(cardB.card.id)).toBeUndefined();
  });

  it('内置题库隐藏列表支持删除、去重持久化与一键恢复', () => {
    restoreAllBuiltInFiles();
    expect(getHiddenBuiltInFiles()).toEqual([]);

    hideBuiltInFile('simulated/maogai.json');
    hideBuiltInFile('simulated/maogai.json');
    hideBuiltInFile('lawbench-mcq.json');
    expect(getHiddenBuiltInFiles()).toEqual(['simulated/maogai.json', 'lawbench-mcq.json']);

    restoreAllBuiltInFiles();
    expect(getHiddenBuiltInFiles()).toEqual([]);
  });
});
