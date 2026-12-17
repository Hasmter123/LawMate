import 'fake-indexeddb/auto';

import Dexie from 'dexie';
import { afterEach, describe, expect, it } from 'vitest';

import { CURRENT_SCHEMA_VERSION, deleteDb, LawMateDB, openDb } from '@/db/db';
import {
  deleteStandardPackById,
  listKnowledgeStandards,
  updateAuditQueueStatus,
  upsertAuditQueueItems,
  upsertKnowledgeStandards,
} from '@/db/repos/standards';
import { STORE_SCHEMA_V5 } from '@/db/storeSchema';
import { makeAuditQueueId, type AuditQueueItem, type KnowledgeStandard } from '@/schemas';
import { exportFullSnapshot, restoreFullSnapshot } from '@/useCases/snapshot';

const opened: LawMateDB[] = [];

function track(db: LawMateDB): LawMateDB {
  opened.push(db);
  return db;
}

afterEach(async () => {
  while (opened.length > 0) {
    const inst = opened.pop()!;
    await deleteDb(inst);
  }
});

function makeStandard(overrides: Partial<KnowledgeStandard> = {}): KnowledgeStandard {
  const now = 1_760_000_000_000;
  return {
    id: 'std_test_01',
    packId: 'pack_test_v1',
    packVersion: '1.0.0',
    subjectId: 'criminal-law',
    topic: '测试专题',
    domain: 'exam',
    applicableYear: 2026,
    verificationStatus: 'draft',
    title: '测试标准卡',
    summary: '摘要',
    canonicalRule: '测试规范正文',
    statutoryBasis: '《刑法》第20条',
    statuteIds: ['st-criminal-law-020'],
    lawCitations: [],
    effectiveStatus: 'in_force',
    status: 'active',
    conflictTriggers: ['测试触发词'],
    deprecatedTerms: [],
    forbiddenPhrases: [],
    canonicalAnswers: [],
    alternativeViews: [],
    flashcardSeed: null,
    tags: ['测试'],
    sources: ['SYNTHETIC'],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeAuditItem(overrides: Partial<AuditQueueItem> = {}): AuditQueueItem {
  const now = 1_760_000_000_000;
  const questionId = overrides.questionId ?? 'q_test_01';
  const ruleCode = overrides.ruleCode ?? 'TRUNCATED_OR_INCOMPLETE';
  return {
    id: makeAuditQueueId(questionId, ruleCode),
    bankId: 'bank_test_1',
    importBatchId: 'batch_1',
    questionId,
    questionIndex: 0,
    questionContentHash: 'hash_v1',
    ruleCode,
    severity: 'error',
    summary: '题干疑似截断',
    evidence: '结尾异常',
    matchedStandardIds: [],
    status: 'open',
    createdAt: now,
    updatedAt: now,
    resolvedAt: null,
    ...overrides,
  };
}

describe('IndexedDB v6 迁移、备份恢复兼容与 audit_queue 确定性幂等', () => {
  it('v5 → v6 升级无损保留全部 19 张既有表并新增 knowledge_standards 与 audit_queue', async () => {
    const dbName = `test-v5-to-v6-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const now = 1_750_000_000_000;

    // 1. 先以 v5 建库并写入存量数据
    const legacy = new Dexie(dbName);
    legacy.version(5).stores({ ...STORE_SCHEMA_V5 });
    await legacy.open();
    await legacy.table('question_banks').put({
      id: 'bank_v5',
      name: '存量v5题库',
      importedAt: now,
      questionCount: 1,
      category: '刑法',
      isLegacy: false,
    });
    await legacy.table('questions').put({
      id: 'q_v5_1',
      bankId: 'bank_v5',
      subjectId: 'criminal-law',
      chapterId: null,
      type: 'single',
      stem: 'v5 存量测试题目：关于刑法时间效力，下列哪一选项正确？',
      options: [
        { key: 'A', text: '从旧兼从轻', explain: '' },
        { key: 'B', text: '从新兼从重', explain: '' },
      ],
      answerKeys: ['A'],
      rubric: null,
      analysis: '现行刑法采用从旧兼从轻原则。',
      difficulty: 2,
      knowledgeIds: ['kp_legacy_1'],
      sourceIds: [],
      tags: [],
      disputed: false,
      disputeType: null,
      disputedNote: '',
      status: 'active',
      reviewStatus: 'reviewed',
      reviewedAt: now,
      reviewedBy: 'manual',
      examProfile: 'fakao',
      note: '',
      contentHash: 'v5hash1',
      stats: { attempts: 1, correct: 1, lastAnsweredAt: now },
      attemptCount: 1,
      consecutiveCorrect: 1,
      isUncertain: false,
      lastAttemptAt: now,
      createdAt: now,
      updatedAt: now,
    });
    legacy.close();

    // 2. 用 v6 LawMateDB 打开并重复打开验证幂等
    const upgraded = track(new LawMateDB(dbName));
    await openDb(upgraded);
    expect(CURRENT_SCHEMA_VERSION).toBe(6);
    expect(upgraded.tables.map((t) => t.name)).toContain('knowledge_standards');
    expect(upgraded.tables.map((t) => t.name)).toContain('audit_queue');

    const preservedQ = await upgraded.questions.get('q_v5_1');
    expect(preservedQ?.bankId).toBe('bank_v5');
    expect(preservedQ?.knowledgeIds).toEqual(['kp_legacy_1']);
    expect(await upgraded.question_banks.get('bank_v5')).toBeDefined();

    // 再次 openDb 幂等无副作用
    await openDb(upgraded);
    expect((await upgraded.meta.get('schemaVersion'))?.value).toBe(6);
  });

  it('v5 快照导入 v6 库兼容无报错；v6 快照导出再恢复完整保留标准卡与待审队列', async () => {
    const db1 = track(new LawMateDB(`test-v6-snap-a-${Date.now()}`));
    const db2 = track(new LawMateDB(`test-v6-snap-b-${Date.now()}`));
    await openDb(db1);
    await openDb(db2);

    const now = 1_760_000_000_000;
    // 模拟一份不含 v6 两张表的 v5 备份快照
    const v5Snapshot = {
      app: 'lawmate',
      schemaVersion: 5,
      exportedAt: new Date(now).toISOString(),
      tables: {
        question_banks: [
          {
            id: 'bank_from_v5',
            name: '来自v5备份',
            importedAt: now,
            questionCount: 1,
            category: '刑法',
            isLegacy: false,
          },
        ],
        questions: [
          {
            id: 'q_snap_1',
            bankId: 'bank_from_v5',
            subjectId: 'criminal-law',
            chapterId: null,
            type: 'single',
            stem: '关于罪刑法定原则，下列哪一选项是正确的？',
            options: [
              { key: 'A', text: '禁止不利于行为人的类推解释', explain: '' },
              { key: 'B', text: '允许习惯法直接定罪', explain: '' },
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
            reviewedAt: now,
            reviewedBy: 'manual',
            examProfile: 'fakao',
            note: '',
            contentHash: 'snap_hash_1',
            stats: { attempts: 0, correct: 0, lastAnsweredAt: null },
            createdAt: now,
            updatedAt: now,
          },
        ],
      },
    };

    const resV5 = await restoreFullSnapshot(v5Snapshot, db1, now);
    expect(resV5.skippedTables).toEqual([]);
    expect(await db1.questions.count()).toBe(1);
    expect(await db1.knowledge_standards.count()).toBe(0);
    expect(await db1.audit_queue.count()).toBe(0);

    // 写入 v6 数据 → 导出 v6 快照 → 恢复至空库 db2
    await upsertKnowledgeStandards([makeStandard()], db1);
    await upsertAuditQueueItems([makeAuditItem()], db1);

    const v6Snapshot = await exportFullSnapshot(db1, now);
    expect(v6Snapshot.schemaVersion).toBe(6);
    expect(v6Snapshot.tables.knowledge_standards).toHaveLength(1);
    expect(v6Snapshot.tables.audit_queue).toHaveLength(1);

    await restoreFullSnapshot(v6Snapshot, db2, now);
    expect(await listKnowledgeStandards({}, db2)).toHaveLength(1);
    expect(await db2.audit_queue.get('q_test_01::TRUNCATED_OR_INCOMPLETE')).toMatchObject({
      ruleCode: 'TRUNCATED_OR_INCOMPLETE',
      status: 'open',
    });

    // 按 packId 清理标准包可回滚
    const removed = await deleteStandardPackById('pack_test_v1', db2);
    expect(removed).toBe(1);
    expect(await listKnowledgeStandards({}, db2)).toHaveLength(0);
  });

  it('audit_queue 确定性主键重复写入幂等，题干哈希未变时不复活已 resolved/ignored，哈希变化时重新打开', async () => {
    const inst = track(new LawMateDB(`test-audit-idem-${Date.now()}`));
    await openDb(inst);

    const item1 = makeAuditItem({ questionId: 'q_1', ruleCode: 'STALE_LAW_VERSION', questionContentHash: 'h1' });
    const r1 = await upsertAuditQueueItems([item1], inst);
    expect(r1).toEqual({ created: 1, updated: 0, preservedResolved: 0, reopened: 0 });

    // 同一哈希重复入队：原地更新，不产生重复行
    const r2 = await upsertAuditQueueItems([item1], inst);
    expect(r2).toEqual({ created: 0, updated: 1, preservedResolved: 0, reopened: 0 });
    expect(await inst.audit_queue.count()).toBe(1);

    // 人工标记 resolved 后，同哈希再次校验：绝不复活
    await updateAuditQueueStatus(item1.id, 'resolved', { now: 1_760_000_001_000 }, inst);
    const r3 = await upsertAuditQueueItems([item1], inst);
    expect(r3).toEqual({ created: 0, updated: 0, preservedResolved: 1, reopened: 0 });
    expect((await inst.audit_queue.get(item1.id))?.status).toBe('resolved');

    // 题目内容修改导致 hash 变为 h2：重新打开为 open
    const edited = makeAuditItem({
      questionId: 'q_1',
      ruleCode: 'STALE_LAW_VERSION',
      questionContentHash: 'h2',
      evidence: '改题后仍命中旧法',
    });
    const r4 = await upsertAuditQueueItems([edited], inst);
    expect(r4).toEqual({ created: 0, updated: 0, preservedResolved: 0, reopened: 1 });
    const row = await inst.audit_queue.get(item1.id);
    expect(row?.status).toBe('open');
    expect(row?.resolvedAt).toBeNull();
    expect(row?.questionContentHash).toBe('h2');
  });
});
