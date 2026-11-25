import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';

import { LawMateDB } from '@/db/db';
import { STORE_SCHEMA_V1 } from '@/db/storeSchema';

/**
 * 迁移 v1 → v2 的真实升级用例。
 *
 * 光靠"新库能建表"证明不了迁移安全：真正会出事的是**老用户库**升级时表被重建、
 * 数据被冲掉。所以这里先手造一个 v1 库、写入数据，再用正式实现打开（声明 v1+v2），
 * 检查既有行还在、新表可用。
 */

const uniqueName = () => `lawmate-mig-${Date.now()}-${Math.random().toString(36).slice(2)}`;

describe('迁移 v1 → v2', () => {
  it('老库升级后题目与知识点不丢，statutes/cases 可用', async () => {
    const name = uniqueName();

    const v1 = new Dexie(name);
    v1.version(1).stores({ ...STORE_SCHEMA_V1 });
    await v1.open();
    await v1.table('questions').put({ id: 'q_mig_001', subjectId: 'criminal-law', stem: '迁移测试题' });
    await v1.table('knowledgePoints').put({ id: 'kp_mig_001', subjectId: 'criminal-law', title: '迁移测试知识点' });
    v1.close();

    const db = new LawMateDB(name);
    await db.open();

    const tableNames = db.tables.map((t) => t.name);
    expect(tableNames).toContain('statutes');
    expect(tableNames).toContain('cases');

    expect(await db.questions.count()).toBe(1);
    expect(await db.knowledgePoints.count()).toBe(1);
    expect(await db.statutes.count()).toBe(0);
    expect(await db.cases.count()).toBe(0);

    // 新表可写可读（不是空壳）
    await db.statutes.put({
      id: 'st-mig-001',
      lawVersionId: 'lv-mig',
      lawName: '测试法',
      articleNo: '第一条',
      heading: '',
      paragraphs: ['测试条文。'],
      issues: [],
      sourceUrl: 'https://example.com/law',
      status: 'active',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    expect(await db.statutes.count()).toBe(1);

    db.close();
    await Dexie.delete(name);
  });
});
