/** 题库读取：列表筛选、分页、计数。UI 只通过这里读题，不直接拼 Dexie 查询。 */
import type { Question, QuestionType } from '@/schemas';
import { db, writeAtomically } from '@/db/db';

export interface QuestionFilter {
  subjectId?: string;
  chapterId?: string;
  type?: QuestionType;
  reviewStatus?: 'draft' | 'reviewed' | 'rejected';
  search?: string;
}

function matches(q: Question, f: QuestionFilter): boolean {
  if (f.subjectId && q.subjectId !== f.subjectId) return false;
  if (f.chapterId && q.chapterId !== f.chapterId) return false;
  if (f.type && q.type !== f.type) return false;
  if (f.reviewStatus && q.reviewStatus !== f.reviewStatus) return false;
  if (f.search) {
    const s = f.search.trim().toLowerCase();
    if (s) {
      const hay = `${q.stem} ${q.tags.join(' ')} ${q.analysis}`.toLowerCase();
      if (!hay.includes(s)) return false;
    }
  }
  return true;
}

/**
 * 个人题库规模（数百到数千题）下全量读取再过滤是可接受的；
 * 若将来超过 2 万题，应改为按索引查询 + 独立搜索表。
 */
export async function listQuestions(
  filter: QuestionFilter = {},
  page = 0,
  pageSize = 20,
): Promise<{ rows: Question[]; total: number }> {
  const all = filter.subjectId
    ? await db.questions.where('subjectId').equals(filter.subjectId).toArray()
    : await db.questions.toArray();

  const filtered = all.filter((q) => matches(q, filter)).sort((a, b) => b.createdAt - a.createdAt);
  const start = page * pageSize;
  return { rows: filtered.slice(start, start + pageSize), total: filtered.length };
}

export async function countBySubject(): Promise<Record<string, number>> {
  const all = await db.questions.toArray();
  const out: Record<string, number> = {};
  for (const q of all) out[q.subjectId] = (out[q.subjectId] ?? 0) + 1;
  return out;
}

export async function countByReviewStatus(): Promise<{ draft: number; reviewed: number; rejected: number }> {
  const [draft, reviewed, rejected] = await Promise.all([
    db.questions.where('reviewStatus').equals('draft').count(),
    db.questions.where('reviewStatus').equals('reviewed').count(),
    db.questions.where('reviewStatus').equals('rejected').count(),
  ]);
  return { draft, reviewed, rejected };
}

export async function getQuestion(id: string): Promise<Question | undefined> {
  return db.questions.get(id);
}

/**
 * 人工审核：把题目从 draft 提升为 reviewed（或反过来）。
 * 同步调整 status：只有"已审核"的题才能是 active —— 两个字段一个管生命周期、一个管可信度，
 * 但练习抽题要求两者同时成立，因此这里必须一起改，否则会出现"已审核却练不了"的怪状态。
 */
export async function setReviewStatus(
  id: string,
  reviewStatus: 'draft' | 'reviewed' | 'rejected',
): Promise<void> {
  const q = await db.questions.get(id);
  if (!q) throw new Error(`题目不存在：${id}`);
  const now = Date.now();
  await db.questions.update(id, {
    reviewStatus,
    status: reviewStatus === 'reviewed' ? 'active' : 'draft',
    // 审核动作必须留痕：时间 + 来源。撤回时清空，避免"撤回后仍显示上次审核时间"造成误解。
    reviewedAt: reviewStatus === 'reviewed' ? now : null,
    reviewedBy: reviewStatus === 'reviewed' ? 'manual' : null,
    updatedAt: now,
  });
}

/** 标记争议：有学理分歧的题不应默默当标准答案。 */
export async function setDisputed(id: string, disputed: boolean, note = ''): Promise<void> {
  await db.questions.update(id, { disputed, disputedNote: note, updatedAt: Date.now() });
}

/**
 * 批量审核：按当前筛选条件把整批题改为已核对/待审核。
 *
 * 存在的意义：导入 80 道真题后逐题点开是灾难。但仍要求人先看过列表再批量通过——
 * 因此这个函数只在 UI 明确选择筛选条件后才被调用，不做"导入即自动审核"。
 */
export async function bulkSetReviewStatusByFilter(
  filter: QuestionFilter,
  reviewStatus: 'draft' | 'reviewed' | 'rejected',
): Promise<number> {
  const { rows } = await listQuestions(filter, 0, 10_000);
  if (rows.length === 0) return 0;
  const now = Date.now();
  await writeAtomically(['questions'], async () => {
    for (const row of rows) {
      await db.questions.update(row.id, {
        reviewStatus,
        status: reviewStatus === 'reviewed' ? 'active' : 'draft',
        reviewedAt: reviewStatus === 'reviewed' ? now : null,
        reviewedBy: reviewStatus === 'reviewed' ? 'bulk' : null,
        updatedAt: now,
      });
    }
  });
  return rows.length;
}
