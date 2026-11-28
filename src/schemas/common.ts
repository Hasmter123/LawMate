/**
 * 通用基础 schema。
 *
 * 约定（全库一致，不可随意改动）：
 * 1. 所有时间戳一律存 **epoch 毫秒（number）**，不存 Date、不存字符串。
 *    理由：IndexedDB 索引对数字排序最快，JSON 导出无时区歧义，算术直接可用。
 * 2. 只用于"日历日"的字段（法条生效日等）存 `YYYY-MM-DD` 字符串。
 * 3. IndexedDB **不能索引 boolean**（合法键类型只有 number/string/Date/二进制/数组），
 *    因此所有需要按状态筛选的字段一律用字符串枚举，详见 docs/03-数据字典.md。
 * 4. id 一律为可读前缀 + 内容，例如 `q_xf_0001`、`kp_xf_0042`、`src_ppt_03`。
 */
import { z } from 'zod';

import { SUBJECTS } from '@shared/constants';

export type SubjectCode = (typeof SUBJECTS)[number]['code'];
const subjectCodes = SUBJECTS.map((s) => s.code) as [SubjectCode, ...SubjectCode[]];

export const subjectCodeSchema = z.enum(subjectCodes);

export const idSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/, {
    message: 'id 只能由字母、数字、下划线和连字符组成，且不能以符号开头',
  });

export const epochMsSchema = z.number().int().nonnegative();
export const dayKeySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, {
  message: '日期必须为 YYYY-MM-DD',
});

/** 选项编号：单大写字母。超过 Z 时应改用新的题型设计，而不是放宽此规则。 */
export const optionKeySchema = z.string().regex(/^[A-Z]$/, { message: '选项编号必须是单个大写字母' });

export const tagSchema = z.string().trim().min(1).max(24);
export const idListSchema = z.array(idSchema).default([]);

export const questionTypeSchema = z.enum([
  'single',
  'multi',
  'indefinite',
  'tf',
  'subjective',
  /*
   * 法条背诵：题干是「《X法》第N条的内容是什么？」，无选项、无答案字母，
   * 分数来自条文分段的自评采分点。与 subjective 结构相同但语义不同 ——
   * 混成一个类型的话，组卷就分不开「默写条文」和「案例分析」。
   */
  'recite',
]);
export type QuestionType = z.infer<typeof questionTypeSchema>;

/** 按采分点自评计分的题型：结构相同（无选项、无答案字母），语义不同。 */
export const RUBRIC_SCORED_TYPES = ['subjective', 'recite'] as const;

/** 内容生命周期：draft（录入/待审，不进练习）→ active（正式）→ retired（退役，保留历史）。 */
export const contentStatusSchema = z.enum(['draft', 'active', 'retired']);

/** 来源审核状态。AI 生成内容一律从 draft 起步。 */
export const reviewStatusSchema = z.enum(['draft', 'reviewed', 'rejected']);

export const sourceKindSchema = z.enum([
  'teacher_ppt',
  'textbook',
  'statute',
  'judicial_interpretation',
  'exam_system',
  'ai_generated',
  'personal_note',
]);
export type SourceKind = z.infer<typeof sourceKindSchema>;

export const knowledgeTypeSchema = z.enum([
  'concept',
  'feature',
  'elements',
  'conditions',
  'legal_effect',
  'exception',
  'controversy',
  'case',
]);

export const scoringPolicySchema = z.enum([
  'all-or-nothing',
  'per-correct-option',
  'no-wrong-option',
]);
export type ScoringPolicy = z.infer<typeof scoringPolicySchema>;

export const sessionModeSchema = z.enum(['practice', 'exam', 'wrongbook', 'review']);
export type SessionMode = z.infer<typeof sessionModeSchema>;
export const attemptVerdictSchema = z.enum([
  'correct',
  'partial',
  'wrong',
  'unanswered',
  'invalid',
]);
export type AttemptVerdict = z.infer<typeof attemptVerdictSchema>;

export const cardStateSchema = z.enum(['new', 'learning', 'review', 'relearning', 'suspended']);
export const reviewRatingSchema = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);
export type ReviewRating = z.infer<typeof reviewRatingSchema>;

export const EMPTY_STATS = { attempts: 0, correct: 0, lastAnsweredAt: null } as const;
