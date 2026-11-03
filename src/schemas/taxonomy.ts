/** 学科、章节、标签等分类骨架。 */
import { z } from 'zod';

import {
  contentStatusSchema,
  epochMsSchema,
  idSchema,
  subjectCodeSchema,
  tagSchema,
} from './common';

export const subjectSchema = z.object({
  id: idSchema,
  code: subjectCodeSchema,
  name: z.string().trim().min(1).max(40),
  order: z.number().int().nonnegative().default(0),
  createdAt: epochMsSchema,
  updatedAt: epochMsSchema,
});
export type Subject = z.infer<typeof subjectSchema>;

/** 章节树：parentId 为空表示顶层章；层级不建议超过 4 层。 */
export const chapterSchema = z.object({
  id: idSchema,
  subjectId: subjectCodeSchema,
  parentId: idSchema.nullable().default(null),
  title: z.string().trim().min(1).max(80),
  order: z.number().int().nonnegative().default(0),
  status: contentStatusSchema.default('active'),
  createdAt: epochMsSchema,
  updatedAt: epochMsSchema,
});
export type Chapter = z.infer<typeof chapterSchema>;

/** 标签（知识点/题目共用）。 */
export const tagSchemaFull = z.object({
  id: idSchema,
  name: tagSchema,
  subjectId: subjectCodeSchema.nullable().default(null),
  createdAt: epochMsSchema,
});
export type Tag = z.infer<typeof tagSchemaFull>;

/** 错误原因标签：kind=manual 为自评，kind=auto 为系统归因信号。 */
export const errorTagSchema = z.object({
  id: idSchema,
  name: tagSchema,
  kind: z.enum(['manual', 'auto']).default('manual'),
  description: z.string().trim().max(200).default(''),
  order: z.number().int().nonnegative().default(0),
});
export type ErrorTag = z.infer<typeof errorTagSchema>;
