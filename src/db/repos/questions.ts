/** 题库读取：列表筛选、分页、计数。UI 只通过这里读题，不直接拼 Dexie 查询。 */
import type { DisputeType, Question, QuestionType } from '@/schemas';
import { db } from '@/db/db';

export interface QuestionFilter {
  subjectId?: string;
  chapterId?: string;
  type?: QuestionType;
  search?: string;
}

function matches(q: Question, f: QuestionFilter): boolean {
  if (f.subjectId && q.subjectId !== f.subjectId) return false;
  if (f.chapterId && q.chapterId !== f.chapterId) return false;
  if (f.type && q.type !== f.type) return false;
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

/** 按章计数。没写 chapterId 的题不计入任何章，所以各章之和可能小于题目总数。 */
export async function countByChapter(): Promise<Record<string, number>> {
  const all = await db.questions.toArray();
  const out: Record<string, number> = {};
  for (const q of all) {
    if (q.chapterId) out[q.chapterId] = (out[q.chapterId] ?? 0) + 1;
  }
  return out;
}

export async function getQuestion(id: string): Promise<Question | undefined> {
  return db.questions.get(id);
}

/** 标记争议：有学理分歧或旧法疑点的题不应默默当标准答案。审核机制已取消，争议标记是唯一的"存疑"开关。 */
export async function setDisputed(
  id: string,
  disputed: boolean,
  note = '',
  disputeType: DisputeType | null = null,
): Promise<void> {
  await db.questions.update(id, {
    disputed,
    disputeType: disputed ? disputeType : null,
    disputedNote: note,
    updatedAt: Date.now(),
  });
}
