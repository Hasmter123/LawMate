/**
 * 题型分类的语义分组。
 *
 * 为什么需要这一层：`subjective`（案例分析）与 `recite`（法条背诵）在结构上完全一样
 * ——都没有选项、没有答案字母、分数来自 rubric 逐点自评——所以「该怎么作答/怎么判分」
 * 的判断条件永远是两个一起出现。散在五六处写 `type === 'subjective' || type === 'recite'`，
 * 早晚会漏掉一处，症状是背诵题被判成「缺少正确答案」这种莫名其妙的 invalid。
 *
 * 注意：这两个类型在**教学语义**上不能合并。合并后组卷无法把「默写条文」和
 * 「案例分析」分开，而这两件事的练习节奏完全不同。
 */
import { RUBRIC_SCORED_TYPES, type QuestionType } from '@/schemas';

/** 是否按采分点自评计分（而非按选项判对错）。 */
export function isRubricScored(type: QuestionType | string): boolean {
  return (RUBRIC_SCORED_TYPES as readonly string[]).includes(type);
}
