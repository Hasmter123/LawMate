/** 系统运行类实体：导入批次、AI 任务审计、设置、元数据。 */
import { z } from 'zod';

import { epochMsSchema, idSchema } from './common';

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(jsonValueSchema),
  ]),
);

/** 导入批次：用于统计与回滚。createdIds 记录本批次创建了哪些实体。 */
export const importBatchSchema = z.object({
  id: idSchema,
  kind: z.enum(['json', 'markdown', 'docx', 'pdf', 'pptx', 'backup']),
  fileName: z.string().trim().min(1).max(200),
  fileHash: z.string().trim().max(64).default(''),
  stats: z
    .object({
      created: z.number().int().nonnegative().default(0),
      updated: z.number().int().nonnegative().default(0),
      skipped: z.number().int().nonnegative().default(0),
      conflicted: z.number().int().nonnegative().default(0),
      failed: z.number().int().nonnegative().default(0),
    })
    .default({ created: 0, updated: 0, skipped: 0, conflicted: 0, failed: 0 }),
  createdIds: z.array(z.object({ table: z.string().min(1), id: idSchema })).default([]),
  rolledBack: z.boolean().default(false),
  note: z.string().trim().max(500).default(''),
  createdAt: epochMsSchema,
});
export type ImportBatch = z.infer<typeof importBatchSchema>;

/** AI 调用审计（2026-11-25 起不对外提供 AI 功能，此表保留以免迁移，暂不使用）
 *
 * 原设计：只记元信息与用量，不存 Key、不存完整 prompt 文本。 */
export const aiJobSchema = z.object({
  id: idSchema,
  kind: z.enum(['explain_options', 'expand_knowledge', 'variate', 'generate_question']),
  provider: z.enum(['cloudflare-worker', 'local-proxy']).default('cloudflare-worker'),
  model: z.string().trim().max(60).default(''),
  status: z.enum(['pending', 'ok', 'error']).default('pending'),
  promptHash: z.string().trim().max(64).default(''),
  requestSummary: z.string().trim().max(300).default(''),
  responseSummary: z.string().trim().max(300).default(''),
  tokensIn: z.number().int().nonnegative().default(0),
  tokensOut: z.number().int().nonnegative().default(0),
  error: z.string().trim().max(500).default(''),
  createdAt: epochMsSchema,
  finishedAt: epochMsSchema.nullable().default(null),
});
export type AiJob = z.infer<typeof aiJobSchema>;

export const metaRowSchema = z.object({
  key: z.string().min(1).max(60),
  value: jsonValueSchema,
  updatedAt: epochMsSchema,
});
export type MetaRow = z.infer<typeof metaRowSchema>;

export const settingRowSchema = z.object({
  key: z.string().min(1).max(60),
  value: jsonValueSchema,
  updatedAt: epochMsSchema,
});
export type SettingRow = z.infer<typeof settingRowSchema>;
