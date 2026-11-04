import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { exportBank } from '@/useCases/exportBank';
import { importBank, loadExistingIndex, preflight, rollbackImport } from '@/importers/questionBank';
import { db } from '@/db/db';
import { questionSchema } from '@/schemas';

const SUBJECT = 'criminal-law';

function q(over: Record<string, unknown> = {}) {
  return {
    subjectId: SUBJECT,
    type: 'single',
    stem: '甲欲杀乙，误将丙认作乙而杀害，甲的行为属于：',
    options: [
      { key: 'A', text: '对象错误，成立故意杀人罪既遂' },
      { key: 'B', text: '打击错误，成立故意杀人罪未遂' },
    ],
    answerKeys: ['A'],
    sourceIds: ['src_ppt_01'],
    reviewStatus: 'reviewed',
    status: 'active',
    ...over,
  };
}

const SOURCE = {
  id: 'src_ppt_01',
  kind: 'teacher_ppt' as const,
  title: '刑法总论 第3讲',
  locator: 'P12',
};

function bank(questions: unknown[], sources: unknown[] = [SOURCE]) {
  return {
    spec: 'lawmate.questionbank',
    specVersion: 1,
    meta: { title: '测试题库' },
    sources,
    questions,
  };
}

const emptyIndex = { ids: new Map<string, string>(), hashes: new Set<string>() };

describe('preflight（纯函数）', () => {
  it('合法文件全部判为 create，并生成完整待写行', () => {
    const r = preflight(bank([q()]), emptyIndex, { now: 1000 });
    expect(r.ok).toBe(true);
    expect(r.tally.create).toBe(1);
    expect(r.items[0]?.row?.contentHash).toMatch(/^[0-9a-f]{16}$/);
    expect(r.items[0]?.row?.createdAt).toBe(1000);
  });

  it('spec 不对时整份文件拒绝，且不给待写行', () => {
    const r = preflight({ ...bank([q()]), specVersion: 2 }, emptyIndex);
    expect(r.ok).toBe(false);
    expect(r.issues.length).toBeGreaterThan(0);
    expect(r.items).toHaveLength(0);
  });

  it('单题格式错误只废掉那一题，其余照常可导入', () => {
    const r = preflight(bank([q(), q({ stem: '坏题', answerKeys: ['Z'] })]), emptyIndex);
    expect(r.ok).toBe(true);
    expect(r.tally.create).toBe(1);
    expect(r.tally.invalid).toBe(1);
  });

  it('同文件内重复题只保留一题', () => {
    const r = preflight(bank([q(), q()]), emptyIndex);
    expect(r.tally.create).toBe(1);
    expect(r.tally.duplicate).toBe(1);
  });

  it('库中已有相同内容时判为 duplicate', async () => {
    const first = preflight(bank([q()]), emptyIndex);
    const row = first.items[0]!.row!;
    const r = preflight(bank([q()]), {
      ids: new Map([[row.id, row.contentHash]]),
      hashes: new Set([row.contentHash]),
    });
    expect(r.tally.duplicate).toBe(1);
    expect(r.tally.create).toBe(0);
  });

  it('id 冲突且内容不同：skip 跳过、overwrite 覆盖、keep-both 另存', () => {
    const existingRow = questionSchema.parse({
      ...q(),
      id: 'q_xf_0001',
      createdAt: 1,
      updatedAt: 1,
      contentHash: 'ffffffffffffffff',
    });
    const index = {
      ids: new Map([['q_xf_0001', 'ffffffffffffffff']]),
      hashes: new Set(['ffffffffffffffff']),
    };
    const conflicting = bank([q({ id: 'q_xf_0001', stem: '完全不同的题干' })]);

    expect(preflight(conflicting, index, { policy: 'skip' }).tally.conflictSkipped).toBe(1);
    expect(preflight(conflicting, index, { policy: 'overwrite' }).tally.update).toBe(1);

    const kept = preflight(conflicting, index, { policy: 'keep-both' });
    expect(kept.tally.create).toBe(1);
    expect(kept.items[0]?.id).toBe('q_xf_0001-b1');
    expect(existingRow.id).toBe('q_xf_0001');
  });

  it('无来源的题照常可用，但会计入 unsourced 统计（不再因无来源被拦）', () => {
    const r = preflight(bank([q({ sourceIds: [], reviewStatus: 'reviewed' })]), emptyIndex);
    expect(r.tally.unsourced).toBe(1);
    expect(r.items[0]?.row?.status).toBe('active');
    // 导入不放行"审核痕迹"：reviewedAt/reviewedBy 必须为空
    expect(r.items[0]?.row?.reviewedAt).toBeNull();
    expect(r.items[0]?.row?.reviewedBy).toBeNull();
  });

  it('引用未声明的来源只警告，不阻断导入（可能是库里已有的来源）', () => {
    const r = preflight(bank([q({ sourceIds: ['src_from_db'] })]), emptyIndex);
    expect(r.ok).toBe(true);
    expect(r.danglingSourceRefs).toEqual(['src_from_db']);
  });
});

describe('importBank（真实写库，fake-indexeddb）', () => {
  beforeEach(async () => {
    await db.open();
    await Promise.all([db.questions.clear(), db.sources.clear(), db.importBatches.clear()]);
  });

  afterEach(async () => {
    await Promise.all([db.questions.clear(), db.sources.clear(), db.importBatches.clear()]);
  });

  it('导入后题目与来源都落库，并记录批次', async () => {
    const { report, batchId } = await importBank(bank([q()]), { fileName: 'a.json' });
    expect(report.tally.create).toBe(1);
    expect(batchId).not.toBeNull();
    expect(await db.questions.count()).toBe(1);
    expect(await db.sources.count()).toBe(1);
    expect(await db.importBatches.count()).toBe(1);
  });

  it('重复导入同一文件不产生重复题', async () => {
    await importBank(bank([q()]));
    const second = await importBank(bank([q()]));
    expect(second.report.tally.create).toBe(0);
    expect(second.report.tally.duplicate).toBe(1);
    expect(await db.questions.count()).toBe(1);
  });

  it('全部是重复时不创建空批次', async () => {
    await importBank(bank([q()]));
    const before = await db.importBatches.count();
    const second = await importBank(bank([q()]));
    expect(second.batchId).toBeNull();
    expect(await db.importBatches.count()).toBe(before);
  });

  it('导出再导入：内容一致且第二次数为 0 新增', async () => {
    await importBank(bank([q(), q({ stem: '第二道题题干', answerKeys: ['B'] })]));
    const exported = await exportBank();
    expect(exported.questions).toHaveLength(2);

    await db.questions.clear();
    const again = await importBank(exported);
    expect(again.report.tally.create).toBe(2);

    const third = await importBank(exported);
    expect(third.report.tally.create).toBe(0);
  });

  it('回滚只删除本批次创建且未被修改的记录', async () => {
    const { batchId } = await importBank(bank([q()]));
    expect(await db.questions.count()).toBe(1);

    const id = (await db.questions.toArray())[0]!.id;
    // 模拟导入后手动改过一题
    await db.questions.update(id, { updatedAt: Date.now() + 10_000 });

    const res = await rollbackImport(batchId!, Date.now() + 20_000);
    expect(res.kept).toBe(1);
    expect(await db.questions.count()).toBe(1);
  });

  it('回滚未修改的记录会真正删除', async () => {
    const { batchId } = await importBank(bank([q()]));
    const res = await rollbackImport(batchId!, Date.now() + 20_000);
    expect(res.removed).toBe(1);
    expect(await db.questions.count()).toBe(0);
  });

  it('loadExistingIndex 能反映已导入的题目', async () => {
    await importBank(bank([q()]));
    const idx = await loadExistingIndex();
    expect(idx.ids.size).toBe(1);
    expect(idx.hashes.size).toBe(1);
  });
});
