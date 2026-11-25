/**
 * 法条与案例：知识中心「法条 / 案例」两个 tab 的数据实体。
 *
 * 两条硬约束（来自 PRD 与 ADR-0009）：
 * 1. 法条必须绑 `lawVersionId`——条文修订后要能判断"当时引用的是哪一版"；
 * 2. 条文原文逐字入库，`sourceUrl` 指向可打开的公开页，缺出处的条目不允许进库。
 *
 * 案例不走评分：它只是"条文 + 要旨"的阅读材料，案例题的 rubric 另说。
 */
import { z } from 'zod';

import { epochMsSchema, idSchema } from './common';

export const statuteSchema = z.object({
  id: idSchema,
  /** 外键 → lawVersions.id；不允许为空。 */
  lawVersionId: idSchema,
  /** 法律名称，如「中华人民共和国刑法」。 */
  lawName: z.string().trim().min(1).max(60),
  /** 条号，如「第二十条」；有之一时写「第十七条之一」。 */
  articleNo: z.string().trim().min(1).max(20),
  /** 条文小标题，如「正当防卫」。 */
  heading: z.string().trim().max(40).default(''),
  /** 按「款」拆分，逐款可引用。 */
  paragraphs: z.array(z.string().trim().min(1).max(2000)).min(1).max(20),
  /** 该条能回答的争点，与案例共用一个词表。 */
  issues: z.array(z.string().trim().min(1).max(60)).default([]),
  /** 条文原文出处（政府/人大公开页）。空字符串＝未核验，不得入库。 */
  sourceUrl: z.string().trim().url(),
  status: z.enum(['active', 'archived']).default('active'),
  createdAt: epochMsSchema,
  updatedAt: epochMsSchema,
});
export type Statute = z.infer<typeof statuteSchema>;

export const caseSchema = z.object({
  id: idSchema,
  title: z.string().trim().min(1).max(120),
  court: z.string().trim().max(60).default(''),
  /** 案号；不起诉决定一类没有案号，留空。 */
  caseNo: z.string().trim().max(60).default(''),
  year: z.number().int().min(1949).max(2100),
  /** 裁判要旨，一段话。 */
  holding: z.string().trim().min(1).max(1200),
  /** 关联到的法条 id（statutes.id）。 */
  statuteIds: z.array(idSchema).default([]),
  issues: z.array(z.string().trim().min(1).max(60)).default([]),
  sourceUrl: z.string().trim().url().or(z.literal('')).default(''),
  createdAt: epochMsSchema,
  updatedAt: epochMsSchema,
});
export type CaseEntry = z.infer<typeof caseSchema>;
