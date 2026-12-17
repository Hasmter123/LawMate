/** 记忆卡片与复习日志（SM-2 变体，接口按 FSRS 形状预留）。 */
import { z } from 'zod';

import {
  cardStateSchema,
  epochMsSchema,
  idSchema,
  reviewRatingSchema,
  subjectCodeSchema,
} from './common';

export const cardSchema = z.object({
  id: idSchema,
  refType: z.enum(['knowledge', 'question', 'standard']),
  refId: idSchema,
  subjectId: subjectCodeSchema.nullable().default(null),
  /**
   * 正反面在生成卡片时快照落库。
   * 目的：即使知识点被改写或删除，历史复习记录仍有意义，卡片不会变成空白。
   */
  front: z.string().trim().min(1).max(500),
  back: z.string().trim().max(4000).default(''),
  /** 原子化知识卡片字段（v4+）：精炼考点设问（≤50字）、核心规范分点、踩坑提示与原题溯源。 */
  frontTitle: z.string().trim().max(120).optional(),
  backRule: z.string().trim().max(4000).optional(),
  pitfallNote: z.string().trim().max(500).optional(),
  /** 卡片类型：standard（默认问答/原子卡）或 cloze（法定期间/易混数字遮字挖空卡）。缺省视为 standard。 */
  cardType: z.enum(['standard', 'cloze']).optional(),
  /** 遮字卡背面易混对比栏（如「判决上诉 15 日 vs 裁定上诉 10 日」）。 */
  contrastNote: z.string().trim().max(500).optional(),
  /** 存量卡片若仍为“长题干 + 选项”旧结构则置 true，供后续批量清洗干跑识别。 */
  needsRefactor: z.boolean().optional(),
  /** 所引法条名称、条号及效力状态备注（无法确认具体条号时允许标注「待核实」，禁止编造条号）。 */
  lawRef: z.string().trim().max(200).optional(),
  /** 法律全称 + 修订年份 + 条号（主要用于法定期间 Cloze 种子卡与规范出处展示）。 */
  lawSource: z.string().trim().max(200).optional(),
  /** 法条效力状态标签（如「现行有效」或「待人工核对」）。 */
  effectiveStatus: z.enum(['现行有效', '待人工核对']).optional(),
  /** 旧卡重构前的原文完整备份，支持一键回退单张卡片。 */
  legacySnapshot: z
    .object({
      front: z.string().max(2000),
      back: z.string().max(4000),
      frontTitle: z.string().max(120).optional(),
      backRule: z.string().max(4000).optional(),
      pitfallNote: z.string().max(500).optional(),
      capturedAt: epochMsSchema,
    })
    .optional(),
  sourceQuestionId: idSchema.nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(40)).optional(),
  state: cardStateSchema.default('new'),
  dueAt: epochMsSchema,
  intervalDays: z.number().nonnegative().default(0),
  /** SM-2 难度因子，钳制在 [1.3, 2.8]。 */
  ease: z.number().min(1.3).max(2.8).default(2.5),
  reps: z.number().int().nonnegative().default(0),
  lapses: z.number().int().nonnegative().default(0),
  lastReviewedAt: epochMsSchema.nullable().default(null),
  suspendedReason: z.string().trim().max(200).default(''),
  createdAt: epochMsSchema,
  updatedAt: epochMsSchema,
});
export type Card = z.infer<typeof cardSchema>;

export const reviewLogSchema = z.object({
  id: idSchema,
  cardId: idSchema,
  rating: reviewRatingSchema,
  prevState: cardStateSchema,
  nextState: cardStateSchema,
  prevDueAt: epochMsSchema,
  nextDueAt: epochMsSchema,
  intervalDays: z.number().nonnegative(),
  /** FSRS 迁移预留字段（v5 兼容扩展）：复习时状态、距上次实际间隔天数、本次计划间隔天数。 */
  state: cardStateSchema.optional(),
  elapsedDays: z.number().nonnegative().optional(),
  scheduledDays: z.number().nonnegative().optional(),
  elapsedMs: z.number().int().nonnegative().default(0),
  reviewedAt: epochMsSchema,
});
export type ReviewLog = z.infer<typeof reviewLogSchema>;
