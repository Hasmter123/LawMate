/**
 * 知识标准中心与导入安检待审队列 Schema（IndexedDB v6）。
 *
 * 设计约束：
 * 1. 不重复造法条表：直接引用既有 `statutes.id` / `lawVersions.id`，未入库司法解释用 `lawCitations` 承接；
 * 2. 避免命名空间污染：题目侧用可选 `standardIds` 与既有 `knowledgeIds` 隔离；
 *    记忆卡侧用 `refType: 'standard'` + 独立 ID（`cd_std_<id>` / `cd_std_cloze_<id>`）隔离；
 * 3. `audit_queue` 使用确定性主键 `${questionId}::${ruleCode}`，重复校验幂等且不复活已处理项。
 */
import { z } from 'zod';

import {
  epochMsSchema,
  idSchema,
  optionKeySchema,
  subjectCodeSchema,
  tagSchema,
} from './common';

export const standardDomainSchema = z.enum(['exam', 'academic']);
export type StandardDomain = z.infer<typeof standardDomainSchema>;

export const standardVerificationStatusSchema = z.enum([
  'draft',
  'cross_checked',
  'human_verified',
  'deprecated',
]);
export type StandardVerificationStatus = z.infer<typeof standardVerificationStatusSchema>;

export const standardEffectiveStatusSchema = z.enum(['in_force', 'amended', 'pending_review']);
export type StandardEffectiveStatus = z.infer<typeof standardEffectiveStatusSchema>;

export const standardStatusSchema = z.enum(['active', 'deprecated']);
export type StandardStatus = z.infer<typeof standardStatusSchema>;

export const standardLawCitationSchema = z.object({
  lawName: z.string().trim().min(1).max(80),
  articleNo: z.string().trim().min(1).max(40),
  effectiveStatus: z.enum(['in_force', 'amended', 'repealed', 'pending']).default('in_force'),
  note: z.string().trim().max(200).default(''),
});
export type StandardLawCitation = z.infer<typeof standardLawCitationSchema>;

export const standardAlternativeViewSchema = z.object({
  school: z.string().trim().min(1).max(80),
  conclusion: z.string().trim().min(1).max(300),
  credit: z.enum(['full', 'partial', 'none']),
  note: z.string().trim().max(300).default(''),
});
export type StandardAlternativeView = z.infer<typeof standardAlternativeViewSchema>;

/**
 * 标准卡派生 SM-2 记忆卡种子：
 * - 若同时存在 `frontTitle` 与 `clozeFront`，下游派生拆为两张独立卡片：
 *   1) 标准原子卡：`cd_std_<standardId>`（`cardType: 'standard'`）
 *   2) 遮字挖空卡：`cd_std_cloze_<standardId>`（`cardType: 'cloze'`）
 */
export const standardFlashcardSeedSchema = z.object({
  frontTitle: z.string().trim().min(1).max(120),
  backRule: z.string().trim().min(1).max(4000),
  pitfallNote: z.string().trim().max(500).default(''),
  lawRef: z.string().trim().max(200).default('待核实'),
  clozeFront: z.string().trim().max(500).optional(),
  contrastNote: z.string().trim().max(500).optional(),
});
export type StandardFlashcardSeed = z.infer<typeof standardFlashcardSeedSchema>;

/** 规则 #4 确定性答案硬比对条目（避免对解析文本做易误报的否定词启发式）。 */
export const standardCanonicalAnswerSchema = z
  .object({
    /** 精确匹配题目的 contentHash 或归一化题干（二者至少提供其一）。 */
    stemHash: z.string().trim().max(64).optional(),
    normalizedStem: z.string().trim().max(500).optional(),
    answerKeys: z.array(optionKeySchema).min(1).max(10),
    note: z.string().trim().max(300).default(''),
  })
  .refine((v) => Boolean(v.stemHash || v.normalizedStem), {
    message: 'canonicalAnswer 必须提供 stemHash 或 normalizedStem 至少一项',
  });
export type StandardCanonicalAnswer = z.infer<typeof standardCanonicalAnswerSchema>;

const knowledgeStandardCoreFields = {
  id: idSchema,
  packId: idSchema,
  packVersion: z.string().trim().min(1).max(32).default('1.0.0'),
  subjectId: subjectCodeSchema,
  topic: z.string().trim().min(1).max(80),
  domain: standardDomainSchema.default('exam'),
  applicableYear: z.number().int().min(1990).max(2100).optional(),
  verificationStatus: standardVerificationStatusSchema.default('draft'),
  title: z.string().trim().min(1).max(120),
  summary: z.string().trim().max(500).default(''),
  canonicalRule: z.string().trim().min(1).max(4000),
  statutoryBasis: z.string().trim().max(1000).default(''),
  /** 关联本地 `statutes.id`（如 `st-criminal-law-020`）。 */
  statuteIds: z.array(idSchema).default([]),
  /** 尚未入本地 `statutes` 的司法解释或版本说明。 */
  lawCitations: z.array(standardLawCitationSchema).default([]),
  effectiveStatus: standardEffectiveStatusSchema.default('in_force'),
  status: standardStatusSchema.default('active'),
  /** 规则引擎数据驱动匹配词（概念/考点触发词）。 */
  conflictTriggers: z.array(z.string().trim().min(1).max(60)).default([]),
  /** 规则 #4 显式废止术语：题干/正确项/解析中命中即触发标准冲突告警。 */
  deprecatedTerms: z.array(z.string().trim().min(1).max(80)).default([]),
  /** 规则 #4 显式禁用/错误表述短语：命中即触发标准冲突告警。 */
  forbiddenPhrases: z.array(z.string().trim().min(1).max(120)).default([]),
  /** 规则 #4 同题干标准答案硬比对表。 */
  canonicalAnswers: z.array(standardCanonicalAnswerSchema).default([]),
  /** 学说争议替代观点（Commit 2 中按显式绑定映射到主观题采分点改判）。 */
  alternativeViews: z.array(standardAlternativeViewSchema).default([]),
  /** 下游 SM-2 原子卡 / Cloze 卡片种子。 */
  flashcardSeed: standardFlashcardSeedSchema.nullable().default(null),
  tags: z.array(tagSchema).default([]),
  sources: z.array(z.string().trim().min(1).max(120)).default([]),
};

export const knowledgeStandardSchema = z.object({
  ...knowledgeStandardCoreFields,
  createdAt: epochMsSchema,
  updatedAt: epochMsSchema,
});
export type KnowledgeStandard = z.infer<typeof knowledgeStandardSchema>;

export const knowledgeStandardImportSchema = z.object({
  ...knowledgeStandardCoreFields,
  packId: idSchema.optional(),
  packVersion: z.string().trim().min(1).max(32).optional(),
  subjectId: subjectCodeSchema.optional(),
  topic: z.string().trim().min(1).max(80).optional(),
});
export type KnowledgeStandardImport = z.infer<typeof knowledgeStandardImportSchema>;

/** 8 类纯确定性本地规则代码。 */
export const AUDIT_RULE_CODES = [
  'TRUNCATED_OR_INCOMPLETE',
  'DUPLICATE_CONTENT',
  'STALE_LAW_VERSION',
  'STANDARD_CONFLICT',
  'KNOWN_CONTROVERSY',
  'MISSING_SOURCE_OR_YEAR',
  'AI_ORIGIN_ISOLATION',
  'UNMATCHED_STANDARD',
] as const;

export const auditRuleCodeSchema = z.enum(AUDIT_RULE_CODES);
export type AuditRuleCode = z.infer<typeof auditRuleCodeSchema>;

export const auditSeveritySchema = z.enum(['error', 'warn', 'info']);
export type AuditSeverity = z.infer<typeof auditSeveritySchema>;

export const auditQueueStatusSchema = z.enum(['open', 'resolved', 'ignored', 'ai_queued']);
export type AuditQueueStatus = z.infer<typeof auditQueueStatusSchema>;

/** 确定性主键：`${questionId}::${ruleCode}`，确保同一题同一规则重复校验幂等。 */
export const auditQueueIdSchema = z
  .string()
  .min(3)
  .max(120)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*::[A-Z0-9_]+$/, {
    message: 'audit_queue 主键格式必须为 <questionId>::<RULE_CODE>',
  });

export const auditQueueItemSchema = z.object({
  id: auditQueueIdSchema,
  bankId: z.string().trim().min(1).max(120),
  importBatchId: z.string().trim().max(80).default(''),
  questionId: idSchema,
  questionIndex: z.number().int().nonnegative().default(0),
  /** 校验时的题目内容哈希：未变时不复活已 resolved/ignored 的历史记录。 */
  questionContentHash: z.string().trim().max(64).default(''),
  ruleCode: auditRuleCodeSchema,
  severity: auditSeveritySchema,
  summary: z.string().trim().min(1).max(300),
  evidence: z.string().trim().max(600).default(''),
  matchedStandardIds: z.array(idSchema).default([]),
  status: auditQueueStatusSchema.default('open'),
  aiReviewNote: z.string().trim().max(2000).optional(),
  createdAt: epochMsSchema,
  updatedAt: epochMsSchema,
  resolvedAt: epochMsSchema.nullable().default(null),
});
export type AuditQueueItem = z.infer<typeof auditQueueItemSchema>;

/** 生成确定性待审队列主键。 */
export function makeAuditQueueId(questionId: string, ruleCode: AuditRuleCode): string {
  return `${questionId}::${ruleCode}`;
}

/** 标准卡派生的 SM-2 原子卡固定 ID。 */
export function standardCardId(standardId: string): string {
  return `cd_std_${standardId}`;
}

/** 标准卡派生的 SM-2 遮字挖空卡固定 ID（与原子卡互不覆盖）。 */
export function standardClozeCardId(standardId: string): string {
  return `cd_std_cloze_${standardId}`;
}

export const STANDARD_PACK_SPEC = 'lawmate-standard-pack' as const;
export const STANDARD_PACK_SPEC_VERSION = 1 as const;

export const standardPackMetaSchema = z.object({
  packId: idSchema,
  title: z.string().trim().min(1).max(120),
  subjectId: subjectCodeSchema,
  topic: z.string().trim().min(1).max(80),
  version: z.string().trim().min(1).max(32).default('1.0.0'),
  builtAt: z.string().trim().max(40).default(''),
  sourceSummary: z.string().trim().max(500).default(''),
  /** 测试专用合成包显式标记（禁止误当人工核校权威包）。 */
  synthetic: z.boolean().optional(),
  note: z.string().trim().max(500).default(''),
});
export type StandardPackMeta = z.infer<typeof standardPackMetaSchema>;
