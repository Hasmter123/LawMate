/**
 * 题目实体。
 *
 * 四种客观题型共用一个结构，靠 `type` + 校验函数约束差异：
 * - single    单选：answerKeys 恰好 1 个
 * - tf        判断：恰好 2 个选项，answerKeys 恰好 1 个
 * - multi     多选：answerKeys ≥ 2
 * - indefinite 不定项：answerKeys ≥ 1（可能只有 1 个正确项）
 */
import { z } from 'zod';

import {
  contentStatusSchema,
  epochMsSchema,
  idSchema,
  optionKeySchema,
  questionTypeSchema,
  RUBRIC_SCORED_TYPES,
  reviewStatusSchema,
  subjectCodeSchema,
  tagSchema,
} from './common';
import { DISPUTE_TYPES } from '@shared/constants';
import { subjectiveRubricSchema } from './rubric';

export const disputeTypeSchema = z.enum(DISPUTE_TYPES);
export type DisputeType = z.infer<typeof disputeTypeSchema>;

export const optionSchema = z.object({
  key: optionKeySchema,
  text: z.string().trim().min(1).max(500),
  /** 逐项解析：为什么对/为什么错。用于错题归因，不是可选的装饰。 */
  explain: z.string().trim().max(1000).default(''),
});
export type QuestionOption = z.infer<typeof optionSchema>;

const questionFields = {
  subjectId: subjectCodeSchema,
  chapterId: idSchema.nullable().default(null),
  type: questionTypeSchema,
  stem: z.string().trim().min(1).max(2000),
  /** 客观题的选项；主观题为空数组（由 refined 校验强约束）。 */
  options: z.array(optionSchema).max(10),
  /** 客观题的答案；主观题为空数组。 */
  answerKeys: z.array(optionKeySchema).max(10),
  /** 仅主观题有：三段论采分点。客观题必须为 null。 */
  rubric: subjectiveRubricSchema.nullable().default(null),
  analysis: z.string().trim().max(4000).default(''),
  difficulty: z.number().int().min(1).max(5).default(3),
  knowledgeIds: z.array(idSchema).default([]),
  /** 关联的权威知识标准卡 ID（与既有 knowledgeIds 隔离，避免污染 v1 笔记树/章节路由）。 */
  standardIds: z.array(idSchema).optional(),
  sourceIds: z.array(idSchema).default([]),
  tags: z.array(tagSchema).default([]),
  /** 学理/答案存在争议时置 true：UI 必须显著标注，且默认不进自动复习。 */
  disputed: z.boolean().default(false),
  /** 争议细分类型（可选，null 兼容旧版只含 disputed 布尔值的数据）。 */
  disputeType: disputeTypeSchema.nullable().default(null),
  disputedNote: z.string().trim().max(1000).default(''),
  status: contentStatusSchema.default('draft'),
  reviewStatus: reviewStatusSchema.default('draft'),
  /** 审核动作发生的时间。为 null 表示从未审核（或本次升级前审核、未留痕）。 */
  reviewedAt: epochMsSchema.nullable().default(null),
  /** 审核来源：人工逐题、批量通过、导入时即标注（便于回溯是谁放行的）。 */
  reviewedBy: z.enum(['manual', 'bulk', 'import']).nullable().default(null),
  examProfile: z.enum(['fakao', 'campus', 'textbook', 'other']).default('fakao'),
  note: z.string().trim().max(500).default(''),
};

type QuestionShape = {
  type: z.infer<typeof questionTypeSchema>;
  options: { key: string }[];
  answerKeys: string[];
  rubric?: unknown;
};

/** 结构自洽校验：题型与答案数量、选项编号唯一、答案必须是选项的子集。 */
function checkQuestionConsistency(v: QuestionShape, ctx: z.RefinementCtx): void {
  const keys = v.options.map((o) => o.key);
  const keySet = new Set(keys);
  if (keySet.size !== keys.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['options'], message: '选项编号重复' });
  }

  // 主观案例题与法条背诵走另一套约束：没有选项、没有 answerKeys，必须有采分点。
  if ((RUBRIC_SCORED_TYPES as readonly string[]).includes(v.type)) {
    const label = v.type === 'recite' ? '背诵题' : '主观题';
    if (v.options.length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['options'],
        message: `${label}不应带选项`,
      });
    }
    if (v.answerKeys.length > 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['answerKeys'],
        message: `${label}不应带 answerKeys（分数按 rubric 采分点计算）`,
      });
    }
    if (!v.rubric) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['rubric'],
        message: `${label}必须提供采分点 rubric`,
      });
    }
    return;
  }

  // 客观题不允许带 rubric：混进来会让人以为按采分点给分。
  if (v.rubric) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['rubric'],
      message: '只有主观题可以带 rubric',
    });
  }
  if (v.options.length < 2) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['options'], message: '至少 2 个选项' });
  }
  if (v.answerKeys.length < 1) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['answerKeys'],
      message: '至少 1 个正确答案',
    });
  }

  const answerSet = new Set(v.answerKeys);
  if (answerSet.size !== v.answerKeys.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['answerKeys'], message: '答案编号重复' });
  }
  for (const k of v.answerKeys) {
    if (!keySet.has(k)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['answerKeys'],
        message: `答案 ${k} 不在选项列表中`,
      });
    }
  }

  switch (v.type) {
    case 'single':
    case 'tf':
      if (v.answerKeys.length !== 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['answerKeys'],
          message: `${v.type === 'tf' ? '判断题' : '单选题'}必须恰好 1 个答案`,
        });
      }
      if (v.type === 'tf' && v.options.length !== 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['options'],
          message: '判断题必须恰好 2 个选项',
        });
      }
      break;
    case 'multi':
      if (v.answerKeys.length < 2) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['answerKeys'],
          message: '多选题至少 2 个答案（只有 1 个正确项请用不定项）',
        });
      }
      break;
    case 'indefinite':
      if (v.answerKeys.length < 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['answerKeys'],
          message: '不定项至少 1 个答案',
        });
      }
      break;
  }
}

export const questionStatsSchema = z.object({
  attempts: z.number().int().nonnegative().default(0),
  correct: z.number().int().nonnegative().default(0),
  lastAnsweredAt: epochMsSchema.nullable().default(null),
});

/** 入库实体（完整行）。 */
export const questionSchema = z
  .object({
    id: idSchema,
    /** 所属本地题库 ID（IndexedDB `question_banks` 主键）。缺省时视为 `legacy_default`。 */
    bankId: z.string().trim().min(1).max(120).optional(),
    ...questionFields,
    /** 由题干+选项+答案归一化后计算，用于导入去重与冲突检测。 */
    contentHash: z.string().trim().max(64).default(''),
    stats: questionStatsSchema.default({ attempts: 0, correct: 0, lastAnsweredAt: null }),
    /** 刷题闭环预留扁平字段（v5 兼容扩展，与 stats / wrongItems 同步维护）。 */
    attemptCount: z.number().int().nonnegative().optional(),
    consecutiveCorrect: z.number().int().nonnegative().optional(),
    isUncertain: z.boolean().optional(),
    lastAttemptAt: epochMsSchema.nullable().optional(),
    createdAt: epochMsSchema,
    updatedAt: epochMsSchema,
  })
  .superRefine(checkQuestionConsistency);
export type Question = z.infer<typeof questionSchema>;

/** 导入用：id 可缺省（缺省时按 contentHash 派生），无统计与时间戳。 */
export const questionImportSchema = z
  .object({
    id: idSchema.optional(),
    ...questionFields,
  })
  .superRefine(checkQuestionConsistency);
export type QuestionImport = z.infer<typeof questionImportSchema>;
