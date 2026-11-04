/**
 * 审核留痕。
 *
 * 起因：用户问"这题是什么时候审的"，而当时数据模型里只有 reviewStatus，
 * 既没有 reviewedAt 也没有来源，导致这个问题无法回答。这里把"审核必须是可追溯的动作"
 * 用测试锁住：时间、来源（逐题/批量/导入）、以及撤回时清空。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { db } from '@/db/db';
import { bulkSetReviewStatusByFilter, setReviewStatus } from '@/db/repos/questions';
import { importBank } from '@/importers/questionBank';

function bank(reviewStatus: 'draft' | 'reviewed' = 'draft') {
  return {
    spec: 'lawmate.questionbank',
    specVersion: 1,
    meta: { title: '审核留痕测试' },
    sources: [{ id: 'src_ppt_x', kind: 'teacher_ppt', title: '讲义', locator: 'P1' }],
    questions: [
      {
        subjectId: 'criminal-law',
        type: 'single',
        stem: '这是一道用于测试审核留痕的题目，下列哪一选项正确？',
        options: [
          { key: 'A', text: '选项甲' },
          { key: 'B', text: '选项乙' },
        ],
        answerKeys: ['A'],
        sourceIds: ['src_ppt_x'],
        reviewStatus,
        status: reviewStatus === 'reviewed' ? 'active' : 'draft',
      },
    ],
  };
}

beforeEach(async () => {
  await db.open();
  await Promise.all([db.questions.clear(), db.sources.clear(), db.importBatches.clear()]);
});

afterEach(async () => {
  await Promise.all([db.questions.clear(), db.sources.clear(), db.importBatches.clear()]);
});

describe('审核留痕', () => {
  it('导入的待审核题没有审核时间', async () => {
    await importBank(bank('draft'));
    const [q] = await db.questions.toArray();
    expect(q?.reviewStatus).toBe('draft');
    expect(q?.reviewedAt).toBeNull();
    expect(q?.reviewedBy).toBeNull();
  });

  it('逐题审核记录时间与来源 manual', async () => {
    await importBank(bank('draft'));
    const [q] = await db.questions.toArray();
    const before = Date.now();
    await setReviewStatus(q!.id, 'reviewed');
    const after = await db.questions.get(q!.id);
    expect(after?.reviewStatus).toBe('reviewed');
    expect(after?.reviewedBy).toBe('manual');
    expect(after?.reviewedAt).toBeGreaterThanOrEqual(before);
    expect(after?.reviewedAt).toBeLessThanOrEqual(Date.now());
  });

  it('批量审核记录来源 bulk', async () => {
    await importBank(bank('draft'));
    const n = await bulkSetReviewStatusByFilter({}, 'reviewed');
    expect(n).toBe(1);
    const [q] = await db.questions.toArray();
    expect(q?.reviewedBy).toBe('bulk');
    expect(q?.reviewedAt).not.toBeNull();
  });

  it('撤回审核会清空审核时间与来源（不残留旧痕迹）', async () => {
    await importBank(bank('draft'));
    const [q] = await db.questions.toArray();
    await setReviewStatus(q!.id, 'reviewed');
    await setReviewStatus(q!.id, 'draft');
    const after = await db.questions.get(q!.id);
    expect(after?.reviewStatus).toBe('draft');
    expect(after?.reviewedAt).toBeNull();
    expect(after?.reviewedBy).toBeNull();
  });

  it('文件中标注 reviewed 的题，导入时记为 import 来源', async () => {
    await importBank(bank('reviewed'));
    const [q] = await db.questions.toArray();
    expect(q?.reviewStatus).toBe('reviewed');
    expect(q?.reviewedBy).toBe('import');
    expect(q?.reviewedAt).not.toBeNull();
  });
});
