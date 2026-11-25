/**
 * 题目来源性质：真题 / AI 模拟题（PRD 阶段 3 的口径）。
 *
 * 为什么不给 questions 加字段：来源表 `sources.kind` 本来就有 `ai_generated`
 * （题库 JSON 里模拟题的 sourceIds 都指向 kind=ai_generated 的来源），
 * 所以"这道题是不是 AI 生成的"可以从已存的关系推导出来，不需要改 schema、
 * 不需要迁移老数据，也不会出现"字段和来源互相矛盾"的第二处真相。
 *
 * 判定取"或"：一题只要挂到任意一个 AI 生成来源，就整体按模拟题对待——
 * 宁可多标，不可漏标（模拟题的答案正是最需要人工核对的那一类）。
 */
import type { Source } from '@/schemas';

export function isAiSimulated(sources: readonly Pick<Source, 'kind'>[]): boolean {
  return sources.some((source) => source.kind === 'ai_generated');
}
