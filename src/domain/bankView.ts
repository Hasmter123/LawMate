import type { Question } from '@/schemas';

/**
 * 题库分组视图的纯逻辑：按章归并 + 章内二级排序。
 *
 * 抽成纯函数是为了能测——排序规则一旦退化（比如退回按创建时间），
 * 界面上只会显得"顺序有点怪"，没人会去查，所以必须有断言守着。
 */

/** 题号：id 末尾的数字（q_xzf_sim_001 → 1）。没数字的排到最后。 */
export function questionNo(q: { id: string }): number {
  const m = q.id.match(/(\d+)$/);
  return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER;
}

export interface ChapterGroup {
  /** 章代码；空字符串表示题目没写 chapterId。 */
  chapterId: string;
  items: Question[];
}

/**
 * 章内顺序：题号升序（≈ 教材顺序），题号相同再按创建时间。
 * 只按创建时间排，整批导入的题彼此相差几十毫秒，顺序等于随机。
 */
export function groupByChapter(rows: Question[]): ChapterGroup[] {
  const buckets = new Map<string, Question[]>();
  for (const q of rows) {
    const key = q.chapterId ?? '';
    const bucket = buckets.get(key);
    if (bucket) bucket.push(q);
    else buckets.set(key, [q]);
  }
  for (const items of buckets.values()) {
    items.sort((a, b) => questionNo(a) - questionNo(b) || a.createdAt - b.createdAt);
  }
  return [...buckets.entries()].map(([chapterId, items]) => ({ chapterId, items }));
}
