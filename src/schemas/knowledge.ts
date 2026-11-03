/**
 * 知识点：知识中心的最小单元。
 *
 * `type` 对应你要求的八类模板；`elements` 承载有序条目
 * （构成要件、条件、特征等），使"抄一段话"变成"可逐条追问的结构"。
 */
import { z } from 'zod';

import {
  contentStatusSchema,
  epochMsSchema,
  idSchema,
  knowledgeTypeSchema,
  reviewStatusSchema,
  subjectCodeSchema,
  tagSchema,
} from './common';

export const knowledgeElementSchema = z.object({
  order: z.number().int().nonnegative().default(0),
  text: z.string().trim().min(1).max(800),
  /** 该条要件的来源（可细化到条文号），便于逐条核验。 */
  sourceIds: z.array(idSchema).default([]),
});
export type KnowledgeElement = z.infer<typeof knowledgeElementSchema>;

/** 不含 id 与时间戳的公共字段，供"入库实体"与"导入格式"共用，避免两处定义漂移。 */
const knowledgeCoreFields = {
  subjectId: subjectCodeSchema,
  chapterId: idSchema.nullable().default(null),
  /** 自引用，形成知识点树；必须校验不得成环（写入层负责）。 */
  parentId: idSchema.nullable().default(null),
  type: knowledgeTypeSchema.default('concept'),
  title: z.string().trim().min(1).max(120),
  summary: z.string().trim().max(500).default(''),
  bodyMd: z.string().max(20000).default(''),
  elements: z.array(knowledgeElementSchema).default([]),
  /** Obsidian 双链导入后待匹配的标题，不自动建节点。 */
  relatedTitles: z.array(z.string().trim().min(1).max(120)).default([]),
  sourceIds: z.array(idSchema).default([]),
  tags: z.array(tagSchema).default([]),
  status: contentStatusSchema.default('active'),
  reviewStatus: reviewStatusSchema.default('draft'),
};

export const knowledgePointSchema = z.object({
  id: idSchema,
  ...knowledgeCoreFields,
  createdAt: epochMsSchema,
  updatedAt: epochMsSchema,
});
export type KnowledgePoint = z.infer<typeof knowledgePointSchema>;

/** 导入用：id 可缺省（缺省时按标题+科目派生），无时间戳。 */
export const knowledgePointImportSchema = z.object({
  id: idSchema.optional(),
  ...knowledgeCoreFields,
});
export type KnowledgePointImport = z.infer<typeof knowledgePointImportSchema>;
