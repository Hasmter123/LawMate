/**
 * 来源与法律版本 —— 本项目"可追溯性"的地基。
 *
 * 设计要求：任何题目、知识点都必须能回答"这条知识来自哪里、属于哪种效力层级"。
 * 因此来源不是一段自由文本，而是结构化实体，并被 sourceIds 外键引用。
 */
import { z } from 'zod';

import { dayKeySchema, epochMsSchema, idSchema, sourceKindSchema } from './common';

/** 法律版本：用于追踪法条时效，避免旧题在条文修订后仍被当权威。 */
export const lawVersionSchema = z
  .object({
    id: idSchema,
    lawName: z.string().trim().min(1).max(80),
    versionLabel: z.string().trim().max(40).default(''),
    promulgatedAt: dayKeySchema.nullable().default(null),
    effectiveFrom: dayKeySchema,
    effectiveTo: dayKeySchema.nullable().default(null),
    status: z.enum(['in_force', 'amended', 'repealed', 'pending']).default('in_force'),
    note: z.string().trim().max(500).default(''),
    createdAt: epochMsSchema,
    updatedAt: epochMsSchema,
  })
  .superRefine((v, ctx) => {
    if (v.effectiveTo !== null && v.effectiveTo < v.effectiveFrom) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['effectiveTo'],
        message: '失效日不能早于生效日',
      });
    }
  });
export type LawVersion = z.infer<typeof lawVersionSchema>;

const sourceFields = {
  id: idSchema,
  kind: sourceKindSchema,
  title: z.string().trim().min(1).max(120),
  author: z.string().trim().max(60).default(''),
  publisher: z.string().trim().max(60).default(''),
  edition: z.string().trim().max(40).default(''),
  /** 定位符：页码 / 幻灯片号 / 条文号，例如 "P12"、"第232条"。 */
  locator: z.string().trim().max(60).default(''),
  url: z.string().trim().url().or(z.literal('')).default(''),
  lawVersionId: idSchema.nullable().default(null),
  /** 效力/可信度 1–5，仅用于展示排序与人工判断，不参与自动判分。 */
  reliability: z.number().int().min(1).max(5).default(3),
  note: z.string().trim().max(500).default(''),
};

/**
 * 效力一致性校验：
 * - statute / judicial_interpretation 必须绑定 lawVersionId，否则无法追踪时效；
 * - 其他类型不应绑定（避免把教材误标成法条版本）。
 */
function checkSourceConsistency(
  v: { kind: z.infer<typeof sourceKindSchema>; lawVersionId: string | null },
  ctx: z.RefinementCtx,
): void {
  const needsVersion = v.kind === 'statute' || v.kind === 'judicial_interpretation';
  if (needsVersion && v.lawVersionId === null) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['lawVersionId'],
      message: '法律/司法解释类来源必须绑定 lawVersionId（用于时效追踪）',
    });
  }
  if (!needsVersion && v.lawVersionId !== null) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['lawVersionId'],
      message: '仅法律/司法解释类来源可以绑定 lawVersionId',
    });
  }
}

export const sourceSchema = z
  .object({
    ...sourceFields,
    createdAt: epochMsSchema,
    updatedAt: epochMsSchema,
  })
  .superRefine(checkSourceConsistency);
export type Source = z.infer<typeof sourceSchema>;

/** 导入用：不含时间戳（由写入层补齐）。 */
export const sourceImportSchema = z.object(sourceFields).superRefine(checkSourceConsistency);
export type SourceImport = z.infer<typeof sourceImportSchema>;
