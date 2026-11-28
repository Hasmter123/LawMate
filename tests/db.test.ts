import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { LAW_MATE_TEST_HELPERS } from './helpers';
import { LawMateDB, openDb, writeAtomically } from '@/db/db';
import { CURRENT_SCHEMA_VERSION } from '@/db/migrations';
import { questionSchema } from '@/schemas';

let testDb: LawMateDB;

beforeEach(() => {
  testDb = new LawMateDB(`lawmate-test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
});

afterEach(async () => {
  testDb.close();
  await testDb.delete();
});

describe('数据库基础能力', () => {
  it('能建库并写入 schemaVersion', async () => {
    await openDb(testDb);
    const row = await testDb.meta.get('schemaVersion');
    expect(row?.value).toBe(CURRENT_SCHEMA_VERSION);
  });

  it('题目可写入并按多值索引 tags 查询', async () => {
    await openDb(testDb);
    const q1 = questionSchema.parse(LAW_MATE_TEST_HELPERS.question({ id: 'q_a', tags: ['因果关系'] }));
    const q2 = questionSchema.parse(LAW_MATE_TEST_HELPERS.question({ id: 'q_b', tags: ['错误论'] }));

    await testDb.questions.bulkAdd([q1, q2]);
    expect(await testDb.questions.count()).toBe(2);
    expect(await testDb.questions.where('tags').equals('因果关系').count()).toBe(1);
    expect(await testDb.questions.where('subjectId').equals('criminal-law').count()).toBe(2);
  });

  it('事务内抛错时全部回滚，不留半条数据', async () => {
    await openDb(testDb);
    const q = questionSchema.parse(LAW_MATE_TEST_HELPERS.question({ id: 'q_rollback' }));

    await expect(
      writeAtomically(
        ['questions', 'meta'],
        async () => {
          await testDb.questions.add(q);
          await testDb.meta.put({ key: 'dirty', value: true, updatedAt: Date.now() });
          throw new Error('模拟写入中途失败');
        },
        testDb,
      ),
    ).rejects.toThrow('模拟写入中途失败');

    expect(await testDb.questions.count()).toBe(0);
    expect(await testDb.meta.get('dirty')).toBeUndefined();
  });

  it('复合索引 [questionId+createdAt] 可按前缀范围查询', async () => {
    await openDb(testDb);
    const now = Date.now();
    await testDb.attempts.bulkAdd([
      {
        id: 'a1',
        sessionId: 's1',
        questionId: 'q_x',
        questionVersionHash: '',
        selectedKeys: ['A'],
        verdict: 'wrong',
        isCorrect: false,
        scoreAwarded: 0,
        elapsedMs: 1000,
        answerChanges: 0,
        errorTags: [],
        confidence: null,
        rubricVerdicts: [],
        createdAt: now,
      },
      {
        id: 'a2',
        sessionId: 's1',
        questionId: 'q_x',
        questionVersionHash: '',
        selectedKeys: ['A'],
        verdict: 'correct',
        isCorrect: true,
        scoreAwarded: 1,
        elapsedMs: 900,
        answerChanges: 0,
        errorTags: [],
        confidence: null,
        rubricVerdicts: [],
        createdAt: now + 1000,
      },
    ]);

    const rows = await testDb.attempts.where('[questionId+createdAt]').between(['q_x', 0], ['q_x', now + 5000]).toArray();
    expect(rows).toHaveLength(2);
  });

  it('删除整库后重新打开是空库（供"重置本机数据"使用）', async () => {
    await openDb(testDb);
    await testDb.meta.put({ key: 'x', value: 1, updatedAt: Date.now() });
    testDb.close();
    await testDb.delete();

    const reopened = new LawMateDB(testDb.name);
    await openDb(reopened);
    expect(await reopened.meta.get('x')).toBeUndefined();
    reopened.close();
    await reopened.delete();
  });
});
