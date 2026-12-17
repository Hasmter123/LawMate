/**
 * 知识标准包（`standard-pack.json`）解析与预检器。
 *
 * 两段式设计（与题库导入器保持一致）：
 * ① `preflightStandardPack()` 纯函数：Zod 校验标准卡、查重、可选核对 `statuteIds` 缺失提醒，不碰数据库；
 * ② `importStandardPack()` 事务：将通过预检的标准卡幂等写入 `knowledge_standards`。
 */
import { z } from 'zod';

import { db, type LawMateDB } from '@/db/db';
import { upsertKnowledgeStandards } from '@/db/repos/standards';
import {
  knowledgeStandardImportSchema,
  knowledgeStandardSchema,
  STANDARD_PACK_SPEC,
  STANDARD_PACK_SPEC_VERSION,
  standardPackMetaSchema,
  type KnowledgeStandard,
  type StandardPackMeta,
} from '@/schemas';

const standardPackEnvelopeSchema = z.object({
  spec: z.literal(STANDARD_PACK_SPEC),
  specVersion: z.literal(STANDARD_PACK_SPEC_VERSION),
  meta: standardPackMetaSchema,
  standards: z.array(z.unknown()).min(1, '标准包至少需包含 1 张知识标准卡'),
  /** 可选配套题库（仍遵循 lawmate-question-bank 规范，留给题库导入器独立预检）。 */
  companionBank: z.unknown().optional(),
});

export interface StandardPackPreflightIssue {
  path: string;
  message: string;
}

export interface DanglingCompanionStandardRef {
  questionIndex: number;
  questionId: string;
  standardIds: string[];
}

export interface StandardPackPreflightReport {
  ok: boolean;
  meta: StandardPackMeta | null;
  issues: StandardPackPreflightIssue[];
  /** 非阻断告警（如伴生题库存在悬空 standardIds 引用）。 */
  warnings: string[];
  standards: KnowledgeStandard[];
  /** 引用了本地尚未加载的 `statutes.id`（仅提醒去法典页补齐，不阻断导入）。 */
  missingStatuteIds: string[];
  /** 伴生题库中无法在本包或本地 `knowledge_standards` 命中的悬空 `standardIds`。 */
  danglingCompanionStandardRefs: DanglingCompanionStandardRef[];
  /** 是否附带配套题库 JSON（需在导入流程中另走 questionBank.preflight + auditEngine）。 */
  hasCompanionBank: boolean;
  companionBankRaw?: unknown;
  stats: {
    total: number;
    valid: number;
    invalid: number;
    withDisputes: number;
    withFlashcardSeed: number;
    withClozeSeed: number;
  };
}

/**
 * 纯函数预检 `standard-pack.json`。
 */
export function preflightStandardPack(
  raw: unknown,
  options: {
    existingStatuteIds?: ReadonlySet<string>;
    existingStandardIds?: ReadonlySet<string>;
    now?: number;
  } = {},
): StandardPackPreflightReport {
  const now = options.now ?? Date.now();
  const envelope = standardPackEnvelopeSchema.safeParse(raw);
  if (!envelope.success) {
    return {
      ok: false,
      meta: null,
      issues: envelope.error.issues.map((i) => ({
        path: i.path.join('.') || 'root',
        message: i.message,
      })),
      warnings: [],
      standards: [],
      missingStatuteIds: [],
      danglingCompanionStandardRefs: [],
      hasCompanionBank: false,
      stats: {
        total: 0,
        valid: 0,
        invalid: 0,
        withDisputes: 0,
        withFlashcardSeed: 0,
        withClozeSeed: 0,
      },
    };
  }

  const { meta, standards: rawStandards, companionBank } = envelope.data;
  const issues: StandardPackPreflightIssue[] = [];
  const standards: KnowledgeStandard[] = [];
  const seenIds = new Set<string>();
  const missingStatuteIds = new Set<string>();

  let invalid = 0;
  let withDisputes = 0;
  let withFlashcardSeed = 0;
  let withClozeSeed = 0;

  rawStandards.forEach((entry, index) => {
    const parsed = knowledgeStandardImportSchema.safeParse(entry);
    if (!parsed.success) {
      invalid += 1;
      issues.push({
        path: `standards.${index}`,
        message: parsed.error.issues
          .map((i) => `${i.path.join('.') || 'standard'}: ${i.message}`)
          .join('; '),
      });
      return;
    }

    if (seenIds.has(parsed.data.id)) {
      invalid += 1;
      issues.push({
        path: `standards.${index}.id`,
        message: `标准卡 id 重复：${parsed.data.id}`,
      });
      return;
    }
    seenIds.add(parsed.data.id);

    const row = knowledgeStandardSchema.parse({
      ...parsed.data,
      packId: parsed.data.packId ?? meta.packId,
      packVersion: parsed.data.packVersion ?? meta.version,
      subjectId: parsed.data.subjectId ?? meta.subjectId,
      topic: parsed.data.topic ?? meta.topic,
      createdAt: now,
      updatedAt: now,
    });

    if (options.existingStatuteIds) {
      for (const stId of row.statuteIds) {
        if (!options.existingStatuteIds.has(stId)) {
          missingStatuteIds.add(stId);
        }
      }
    }

    if (row.alternativeViews.length > 0) withDisputes += 1;
    if (row.flashcardSeed) {
      withFlashcardSeed += 1;
      if (row.flashcardSeed.clozeFront) withClozeSeed += 1;
    }
    standards.push(row);
  });

  // 伴生题库 standardIds 悬空引用校验：核对本包 standards[] ∪ 本地已存 knowledge_standards
  const warnings: string[] = [];
  const danglingCompanionStandardRefs: DanglingCompanionStandardRef[] = [];
  if (companionBank && typeof companionBank === 'object' && !Array.isArray(companionBank)) {
    const rawQuestions = (companionBank as { questions?: unknown }).questions;
    if (Array.isArray(rawQuestions)) {
      const knownStandardIds = new Set<string>(seenIds);
      if (options.existingStandardIds) {
        for (const id of options.existingStandardIds) knownStandardIds.add(id);
      }
      rawQuestions.forEach((rawQ, qIdx) => {
        if (!rawQ || typeof rawQ !== 'object' || Array.isArray(rawQ)) return;
        const rec = rawQ as { id?: unknown; standardIds?: unknown };
        if (!Array.isArray(rec.standardIds)) return;
        const missing = rec.standardIds.filter(
          (sid): sid is string => typeof sid === 'string' && sid.trim().length > 0 && !knownStandardIds.has(sid),
        );
        if (missing.length > 0) {
          const qId = typeof rec.id === 'string' && rec.id.trim() ? rec.id : `index#${qIdx}`;
          danglingCompanionStandardRefs.push({
            questionIndex: qIdx,
            questionId: qId,
            standardIds: missing,
          });
          warnings.push(
            `伴生题库第 ${qIdx + 1} 题（${qId}）引用了不存在的标准卡 ID：${missing.join('、')}`,
          );
        }
      });
    }
  }

  return {
    ok: issues.length === 0 && standards.length > 0,
    meta,
    issues,
    warnings,
    standards,
    missingStatuteIds: [...missingStatuteIds],
    danglingCompanionStandardRefs,
    hasCompanionBank: companionBank !== undefined && companionBank !== null,
    companionBankRaw: companionBank,
    stats: {
      total: rawStandards.length,
      valid: standards.length,
      invalid,
      withDisputes,
      withFlashcardSeed,
      withClozeSeed,
    },
  };
}

/** 将通过预检的标准包幂等写入 `knowledge_standards`。 */
export async function importStandardPack(
  report: StandardPackPreflightReport,
  instance: LawMateDB = db,
): Promise<{ packId: string; created: number; updated: number }> {
  if (!report.ok || !report.meta) {
    throw new Error('标准包未通过预检，拒绝写入数据库');
  }
  const { created, updated } = await upsertKnowledgeStandards(report.standards, instance);
  return {
    packId: report.meta.packId,
    created,
    updated,
  };
}
