/** 抽题（组卷）。纯函数 + 可注入随机源，保证测试可复现。 */
import type { Question, QuestionType } from '@/schemas';

export interface SelectionFilter {
  subjectId?: string;
  chapterId?: string;
  type?: QuestionType;
  /** 每题可能挂多个知识点，此处做包含匹配。 */
  knowledgeId?: string;
  difficultyMin?: number;
  difficultyMax?: number;
  /** 是否把有学理争议的题纳入组卷（默认纳入，但 UI 会标注）。 */
  includeDisputed?: boolean;
}

export interface SelectionResult {
  picked: Question[];
  /** 符合条件但数量不足时，缺口多少题（UI 必须如实提示，而不是悄悄少给）。 */
  shortfall: number;
  available: number;
}

/** 判断某题是否满足筛选条件。抽题与列表筛选共用，避免两套口径。 */
export function matchesFilter(q: Question, f: SelectionFilter): boolean {
  if (q.status !== 'active') return false;
  if (q.reviewStatus !== 'reviewed') return false;
  if (f.subjectId && q.subjectId !== f.subjectId) return false;
  if (f.chapterId && q.chapterId !== f.chapterId) return false;
  if (f.type && q.type !== f.type) return false;
  if (f.knowledgeId && !q.knowledgeIds.includes(f.knowledgeId)) return false;
  if (f.difficultyMin !== undefined && q.difficulty < f.difficultyMin) return false;
  if (f.difficultyMax !== undefined && q.difficulty > f.difficultyMax) return false;
  if (f.includeDisputed === false && q.disputed) return false;
  return true;
}

/** Fisher–Yates，不修改入参。 */
export function shuffle<T>(items: readonly T[], rng: () => number = Math.random): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i] as T;
    arr[i] = arr[j] as T;
    arr[j] = tmp;
  }
  return arr;
}

export function pickQuestions(
  pool: readonly Question[],
  filter: SelectionFilter,
  count: number,
  rng: () => number = Math.random,
): SelectionResult {
  const candidates = pool.filter((q) => matchesFilter(q, filter));
  const picked = shuffle(candidates, rng).slice(0, Math.max(0, count));
  return {
    picked,
    available: candidates.length,
    shortfall: Math.max(0, count - picked.length),
  };
}
