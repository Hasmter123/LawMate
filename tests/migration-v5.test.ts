/**
 * Step 3 独立验证测试：
 * 1. 模拟「存量 v1/v3 旧题目 + 存量旧卡片（含长题干+选项旧结构与 SM-2 进度）+ 存量复习日志」
 *    平滑原地升级到 Dexie v5，验证零数据丢失、幂等重复打开不重复创建 legacy_default；
 * 2. 验证全量快照导出与旧版快照（缺 question_banks、含 review_logs/flashcards 别名）兼容恢复；
 * 3. 验证 regression_test_bank.json 完全通过项目真实 preflight() 与 importBank() 校验。
 */
import Dexie from 'dexie';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { CURRENT_SCHEMA_VERSION, db, LawMateDB, openDb } from '@/db/db';
import { STORE_SCHEMA_V3 } from '@/db/storeSchema';
import { detectCardNeedsRefactor } from '@/domain/cardRefactor';
import { importBank, preflight } from '@/importers/questionBank';
import { LEGACY_DEFAULT_BANK_ID, LEGACY_DEFAULT_BANK_NAME } from '@/schemas';
import { exportFullSnapshot, restoreFullSnapshot } from '@/useCases/snapshot';

const TEMP_DBS: string[] = [];

function makeTempDbName(prefix: string): string {
  const name = `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  TEMP_DBS.push(name);
  return name;
}

afterEach(async () => {
  while (TEMP_DBS.length > 0) {
    const name = TEMP_DBS.pop()!;
    await Dexie.delete(name);
  }
});

describe('IndexedDB v3 → v5 原地兼容迁移与幂等性', () => {
  it('存量旧题目、旧卡片（含 SM-2 进度）与复习日志无损迁移，且重复打开保持幂等', async () => {
    const dbName = makeTempDbName('lawmate_mig_v5');
    const t0 = 1_700_000_000_000;
    const t1 = t0 + 86_400_000 * 2;

    // 1. 先用旧版 v3 建库并写入存量数据（无 question_banks、无 bankId、无 cardType/needsRefactor、无 FSRS 字段）
    const legacy = new Dexie(dbName);
    legacy.version(3).stores(STORE_SCHEMA_V3);
    await legacy.open();

    await legacy.table('questions').bulkAdd([
      {
        id: 'q_old_1',
        subjectId: 'civil-law',
        chapterId: null,
        type: 'single',
        stem: '关于善意取得，下列哪一说法正确？',
        options: [
          { key: 'A', text: '须以合理价格转让', explain: '' },
          { key: 'B', text: '盗赃物适用善意取得', explain: '' },
        ],
        answerKeys: ['A'],
        rubric: null,
        analysis: '民法典第311条。',
        difficulty: 2,
        knowledgeIds: [],
        sourceIds: ['src_old'],
        tags: [],
        disputed: false,
        disputeType: null,
        disputedNote: '',
        status: 'active',
        reviewStatus: 'reviewed',
        reviewedAt: t0,
        reviewedBy: 'import',
        examProfile: 'fakao',
        note: '',
        contentHash: 'hash_old_1',
        stats: { attempts: 3, correct: 2, lastAnsweredAt: t1 },
        createdAt: t0,
        updatedAt: t1,
      },
      {
        id: 'q_old_2',
        subjectId: 'criminal-law',
        chapterId: null,
        type: 'single',
        stem: '关于正当防卫，下列哪一说法正确？',
        options: [
          { key: 'A', text: '针对正在进行的不法侵害', explain: '' },
          { key: 'B', text: '可以事后防卫', explain: '' },
        ],
        answerKeys: ['A'],
        rubric: null,
        analysis: '刑法第20条。',
        difficulty: 2,
        knowledgeIds: [],
        sourceIds: ['src_old'],
        tags: [],
        disputed: false,
        disputeType: null,
        disputedNote: '',
        status: 'active',
        reviewStatus: 'reviewed',
        reviewedAt: t0,
        reviewedBy: 'import',
        examProfile: 'fakao',
        note: '',
        contentHash: 'hash_old_2',
        stats: { attempts: 0, correct: 0, lastAnsweredAt: null },
        createdAt: t0 + 1000,
        updatedAt: t0 + 1000,
      },
    ]);

    await legacy.table('wrongItems').add({
      id: 'wi_q_old_1',
      questionId: 'q_old_1',
      subjectId: 'civil-law',
      wrongCount: 1,
      consecutiveCorrect: 1,
      status: 'open',
      firstWrongAt: t0,
      lastWrongAt: t0,
      lastAttemptId: 'att_1',
      errorTags: [],
      note: '',
      createdAt: t0,
      updatedAt: t1,
    });

    await legacy.table('cards').bulkAdd([
      {
        id: 'cd_old_raw_stem',
        refType: 'question',
        refId: 'q_old_1',
        subjectId: 'civil-law',
        front:
          '甲将相机借给乙，乙擅自卖给不知情的丙并约定占有改定。关于本案下列哪一说法正确？\nA. 丙善意取得\nB. 甲仍为所有权人',
        back: 'A. 丙善意取得\nB. 甲仍为所有权人（正确）',
        state: 'review',
        dueAt: t1 + 86_400_000 * 6,
        intervalDays: 6,
        ease: 2.35,
        reps: 3,
        lapses: 1,
        lastReviewedAt: t1,
        suspendedReason: '',
        createdAt: t0,
        updatedAt: t1,
      },
      {
        id: 'cd_old_clean',
        refType: 'knowledge',
        refId: 'kn_1',
        subjectId: 'civil-law',
        front: '普通诉讼时效是几年？',
        back: '3年（《民法典》第188条）。',
        state: 'learning',
        dueAt: t1 + 86_400_000,
        intervalDays: 1,
        ease: 2.5,
        reps: 1,
        lapses: 0,
        lastReviewedAt: t1,
        suspendedReason: '',
        createdAt: t0,
        updatedAt: t1,
      },
    ]);

    await legacy.table('reviewLogs').add({
      id: 'rl_old_1',
      cardId: 'cd_old_raw_stem',
      rating: 2,
      prevState: 'learning',
      nextState: 'review',
      prevDueAt: t0,
      nextDueAt: t1 + 86_400_000 * 6,
      intervalDays: 6,
      elapsedMs: 4200,
      reviewedAt: t1,
    });

    legacy.close();

    // 2. 使用最新版 LawMateDB（v5）原地打开，自动触发 v4 + v5 迁移
    const upgraded = new LawMateDB(dbName);
    await openDb(upgraded);

    expect(CURRENT_SCHEMA_VERSION).toBeGreaterThanOrEqual(5);
    expect((await upgraded.meta.get('schemaVersion'))?.value).toBe(CURRENT_SCHEMA_VERSION);

    // 题目总数无丢失，全部归入 legacy_default 并回填刷题闭环字段
    const qs = await upgraded.questions.toArray();
    expect(qs).toHaveLength(2);
    const q1 = qs.find((q) => q.id === 'q_old_1')!;
    expect(q1.bankId).toBe(LEGACY_DEFAULT_BANK_ID);
    expect(q1.attemptCount).toBe(3);
    expect(q1.consecutiveCorrect).toBe(1);
    expect(q1.isUncertain).toBe(false);
    expect(q1.lastAttemptAt).toBe(t1);

    // question_banks 自动创建唯一 legacy_default 记录（isLegacy: true）
    const banks = await upgraded.question_banks.toArray();
    expect(banks).toHaveLength(1);
    expect(banks[0]).toMatchObject({
      id: LEGACY_DEFAULT_BANK_ID,
      name: LEGACY_DEFAULT_BANK_NAME,
      questionCount: 2,
      isLegacy: true,
    });

    // 卡片总数与全部 SM-2 进度无丢失，并正确识别 needsRefactor
    const cards = await upgraded.cards.toArray();
    expect(cards).toHaveLength(2);
    const rawCard = cards.find((c) => c.id === 'cd_old_raw_stem')!;
    expect(rawCard.cardType).toBe('standard');
    expect(rawCard.needsRefactor).toBe(true);
    expect(rawCard.ease).toBe(2.35);
    expect(rawCard.intervalDays).toBe(6);
    expect(rawCard.reps).toBe(3);
    expect(rawCard.lapses).toBe(1);

    const cleanCard = cards.find((c) => c.id === 'cd_old_clean')!;
    expect(cleanCard.cardType).toBe('standard');
    expect(cleanCard.needsRefactor).toBe(false);

    // reviewLogs 回填 FSRS 预留字段
    const logs = await upgraded.reviewLogs.toArray();
    expect(logs).toHaveLength(1);
    expect(logs[0]?.state).toBe('learning');
    expect(logs[0]?.scheduledDays).toBe(6);
    expect(logs[0]?.elapsedDays).toBe(2);

    // 3. 重复关闭再打开：保持完全幂等，不产生重复 legacy_default
    upgraded.close();
    const reopened = new LawMateDB(dbName);
    await openDb(reopened);
    expect(await reopened.question_banks.count()).toBe(1);
    expect(await reopened.questions.count()).toBe(2);
    expect(await reopened.cards.count()).toBe(2);
    reopened.close();
  });

  it('detectCardNeedsRefactor 区分旧版“长题干+选项”卡与新版原子卡/遮字卡', () => {
    expect(
      detectCardNeedsRefactor({
        cardType: 'standard',
        front: '下列哪项正确？ A. 有效 B. 无效',
        back: 'A',
      }),
    ).toBe(true);
    expect(
      detectCardNeedsRefactor({
        cardType: 'cloze',
        front: '民事一审判决上诉期为 {{15日}}。'.repeat(5),
        back: '民诉法第171条',
      }),
    ).toBe(false);
    expect(
      detectCardNeedsRefactor({
        cardType: 'standard',
        frontTitle: '善意取得的四项构成要件是什么？',
        front: '善意取得的四项构成要件是什么？',
        back: '无权处分、善意、合理价格、交付/登记',
      }),
    ).toBe(false);
  });
});

describe('全量快照导出与旧版备份兼容恢复', () => {
  it('支持 v5 导出恢复与旧版无 question_banks / 含别名表的快照兼容恢复', async () => {
    const dbName = makeTempDbName('lawmate_snap_v5');
    const instance = new LawMateDB(dbName);
    await openDb(instance);

    const now = 1_700_100_000_000;
    const legacyBackup = {
      app: 'lawmate',
      schemaVersion: 3,
      exportedAt: new Date(now).toISOString(),
      tables: {
        questions: [
          {
            id: 'q_bak_1',
            subjectId: 'civil-law',
            chapterId: null,
            type: 'single',
            stem: '测试备份题目',
            options: [
              { key: 'A', text: '对', explain: '' },
              { key: 'B', text: '错', explain: '' },
            ],
            answerKeys: ['A'],
            rubric: null,
            analysis: '',
            difficulty: 2,
            knowledgeIds: [],
            sourceIds: [],
            tags: [],
            disputed: false,
            disputeType: null,
            disputedNote: '',
            status: 'active',
            reviewStatus: 'reviewed',
            reviewedAt: null,
            reviewedBy: null,
            examProfile: 'fakao',
            note: '',
            contentHash: 'h_bak_1',
            stats: { attempts: 2, correct: 1, lastAnsweredAt: now },
            createdAt: now,
            updatedAt: now,
          },
        ],
        flashcards: [
          {
            id: 'cd_bak_1',
            refType: 'question',
            refId: 'q_bak_1',
            subjectId: 'civil-law',
            front: '题目很长'.repeat(30),
            back: 'A. 选项一',
            state: 'review',
            dueAt: now + 86_400_000,
            intervalDays: 4,
            ease: 2.4,
            reps: 2,
            lapses: 0,
            lastReviewedAt: now,
            suspendedReason: '',
            createdAt: now,
            updatedAt: now,
          },
        ],
        review_logs: [
          {
            id: 'rl_bak_1',
            cardId: 'cd_bak_1',
            rating: 2,
            prevState: 'learning',
            nextState: 'review',
            prevDueAt: now - 86_400_000,
            nextDueAt: now + 86_400_000 * 4,
            intervalDays: 4,
            elapsedMs: 1200,
            reviewedAt: now,
          },
        ],
      },
    };

    const res = await restoreFullSnapshot(legacyBackup, instance, now);
    expect(res.normalizedLegacyBank).toBe(true);
    expect(await instance.question_banks.get(LEGACY_DEFAULT_BANK_ID)).toMatchObject({
      isLegacy: true,
      questionCount: 1,
    });
    expect((await instance.questions.get('q_bak_1'))?.attemptCount).toBe(2);
    expect((await instance.cards.get('cd_bak_1'))?.needsRefactor).toBe(true);
    expect((await instance.reviewLogs.get('rl_bak_1'))?.scheduledDays).toBe(4);

    // 再导出为最新快照，确认包含 question_banks 与 reviewLogs
    const exported = await exportFullSnapshot(instance, now + 1000);
    expect(exported.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(exported.tables.question_banks).toHaveLength(1);
    expect(exported.tables.reviewLogs).toHaveLength(1);
    instance.close();
  });
});

describe('regression_test_bank.json 真机回归题库模板校验', () => {
  it('通过项目真实 preflight() 与 importBank() 导入，覆盖 7 道全边界测试题', async () => {
    await db.open();
    await Promise.all([
      db.questions.clear(),
      db.sources.clear(),
      db.question_banks.clear(),
      db.importBatches.clear(),
    ]);

    const raw: unknown = JSON.parse(
      readFileSync(path.resolve(process.cwd(), 'regression_test_bank.json'), 'utf8'),
    );
    const report = preflight(raw, { ids: new Map(), hashes: new Set() });
    expect(report.ok).toBe(true);
    expect(report.tally.total).toBe(7);
    expect(report.tally.invalid).toBe(0);
    expect(report.tally.create).toBe(7);

    const imported = await importBank(raw, { fileName: 'regression_test_bank.json' });
    expect(imported.bankId).toBeTruthy();

    const bank = await db.question_banks.get(imported.bankId!);
    expect(bank).toMatchObject({
      questionCount: 7,
      isLegacy: false,
    });

    const longCase = await db.questions.get('q_reg_01_long_case');
    expect(longCase?.stem.length).toBeGreaterThan(300);

    const longOpts = await db.questions.get('q_reg_02_long_options');
    expect(longOpts?.options.every((o) => o.text.length >= 40)).toBe(true);

    const subj = await db.questions.get('q_reg_07_subjective');
    expect(subj?.type).toBe('subjective');
    expect(subj?.rubric?.points.length).toBeGreaterThanOrEqual(3);

    await Promise.all([
      db.questions.clear(),
      db.sources.clear(),
      db.question_banks.clear(),
      db.importBatches.clear(),
    ]);
  });
});
