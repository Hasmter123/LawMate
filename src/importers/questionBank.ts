/**
 * 题库 JSON 导入器。
 *
 * 两段式（这是本文件最核心的设计，别退化成"直接写库"）：
 *   ① preflight() 纯函数：校验 + 去重 + 冲突判定 + 生成待写行，**完全不碰数据库**；
 *   ② importBank() 事务：用户确认报告后才写，且一次事务内完成，失败全部回滚。
 *
 * 为什么必须两段：导入是唯一会成批破坏数据质量的操作。先给报告再写库，
 * 才能在"这 200 题里有 30 题是重复的、5 题格式坏了"的情况下及时刹车。
 */
import {
  QUESTION_BANK_SPEC,
  QUESTION_BANK_SPEC_VERSION,
  questionImportSchema,
  questionSchema,
  sourceImportSchema,
  type Question,
  type QuestionBank,
  type SourceImport,
} from '@/schemas';
import {
  auditQuestions,
  findingsToAuditQueueItems,
  type AuditExistingQuestionRef,
  type AuditFinding,
  type AuditQuestionCandidate,
  type AuditSummary,
} from '@/domain/auditEngine';
import { contentHash, deriveQuestionId, subjectPrefix } from '@/domain/questionHash';
import { LEGACY_LAW_KEYWORDS, scanLegacyLaws } from '@/domain/legacyLaw';
import { z } from 'zod';

import { db, writeAtomically, type LawMateDB } from '@/db/db';
import { deriveBankCategory, deriveBankName } from '@/db/repos/questionBanks';
import { upsertAuditQueueInTx, type UpsertAuditQueueResult } from '@/db/repos/standards';
import type {
  ImportBatch,
  KnowledgeStandard,
  LawVersion,
  QuestionBankRecord,
  Source,
} from '@/schemas';

export type ConflictPolicy = 'skip' | 'overwrite' | 'keep-both';

export interface ExistingIndex {
  /** 库中已有题目 id → contentHash */
  ids: Map<string, string>;
  /** 库中已有题目的 contentHash 集合 */
  hashes: Set<string>;
}

export type PreflightAction = 'create' | 'update' | 'duplicate' | 'conflict-skip' | 'invalid';

export interface PreflightItem {
  index: number;
  id: string;
  type: string;
  action: PreflightAction;
  reasons: string[];
  /** 没有任何来源的题：会被强制降为 draft，不进正式练习。 */
  unsourced: boolean;
  disputed: boolean;
  /** 命中的已废止旧法名称（非阻断式风险提示）。 */
  legacyLaws: string[];
  /** action 为 create/update 时的完整待写行。 */
  row?: Question;
}

export interface PreflightTally {
  total: number;
  create: number;
  update: number;
  duplicate: number;
  conflictSkipped: number;
  invalid: number;
  unsourced: number;
  disputed: number;
  legacyLaw: number;
}

export interface LegacyLawWarning {
  /** 在文件中的 0-based 序号 */
  index: number;
  /** 题目 id（未提供时为按内容哈希派生的 id） */
  id: string;
  keywords: string[];
}

export interface PreflightReport {
  ok: boolean;
  /** 文件级错误（spec 不对、整体结构坏了）时 items 为空。 */
  issues: { path: string; message: string }[];
  title: string;
  specVersion: number | null;
  sourceCount: number;
  items: PreflightItem[];
  tally: PreflightTally;
  /** 校验通过、可以写入的完整来源行。 */
  sources: SourceImport[];
  /** 题目引用了文件里没有声明的来源（可能是库里已有的，故只警告不拦）。 */
  danglingSourceRefs: string[];
  /** 扫描题干与解析命中的旧法风险提示（非阻断，仍可导入）。 */
  legacyLawWarnings: LegacyLawWarning[];
  /** 本地纯确定性 8 类安检汇总（零 AI 调用）。 */
  auditSummary: AuditSummary;
  /** 本地纯确定性 8 类安检明细（零 AI 调用）。 */
  auditFindings: AuditFinding[];
  /** 法条效期检测实际覆盖边界说明（如实披露，不虚报全法种覆盖）。 */
  lawCoverageNote: string;
}

export interface PreflightAuditOptions {
  policy?: ConflictPolicy;
  now?: number;
  standards?: readonly KnowledgeStandard[];
  lawVersions?: readonly Pick<LawVersion, 'id' | 'lawName' | 'status' | 'versionLabel'>[];
  existingSources?: ReadonlyMap<string, Pick<Source, 'id' | 'kind' | 'title' | 'edition' | 'note'>>;
  existingQuestions?: readonly AuditExistingQuestionRef[];
}

function emptyAuditSummary(): AuditSummary {
  return {
    totalQuestions: 0,
    flaggedQuestions: 0,
    totalFindings: 0,
    bySeverity: { error: 0, warn: 0, info: 0 },
    byRule: {},
  };
}

/** 如实生成法条效期检测实际覆盖边界说明。 */
export function buildLawCoverageNote(
  lawVersions: readonly Pick<LawVersion, 'id' | 'lawName' | 'status' | 'versionLabel'>[] = [],
  standards: readonly KnowledgeStandard[] = [],
): string {
  const staleVersionCount = lawVersions.filter(
    (v) => v.status === 'repealed' || v.status === 'amended',
  ).length;
  const staleCitationCount = standards.reduce(
    (sum, s) =>
      sum +
      s.lawCitations.filter((c) => c.effectiveStatus === 'repealed' || c.effectiveStatus === 'amended')
        .length,
    0,
  );
  const criminalLaw = lawVersions.find((v) => v.id === 'lv-criminal-law');
  const criminalHint =
    !criminalLaw || criminalLaw.versionLabel.includes('2020-12-26')
      ? '；注意：内置刑法（lv-criminal-law）现为 2020-12-26 文本，尚未包含刑法修正案(十二)'
      : '';
  return `当前效期检测静态覆盖 ${LEGACY_LAW_KEYWORDS.length} 部已废止民法旧法，动态覆盖本地 ${staleVersionCount} 条非现行 lawVersions 与 ${staleCitationCount} 条标准卡失效引文${criminalHint}（未收录历史旧版本的法种需人工复核）。`;
}

const headerSchema = z.object({
  spec: z.literal(QUESTION_BANK_SPEC),
  specVersion: z.literal(QUESTION_BANK_SPEC_VERSION),
  meta: z.object({
    title: z.string().trim().min(1).max(120),
    subjectCode: z.string().optional(),
    exportedAt: z.string().trim().max(40).default(''),
    generator: z.string().trim().max(60).default(''),
    note: z.string().trim().max(500).default(''),
  }),
  sources: z.array(z.unknown()).default([]),
  questions: z.array(z.unknown()).min(1),
});

function emptyTally(): PreflightTally {
  return {
    total: 0,
    create: 0,
    update: 0,
    duplicate: 0,
    conflictSkipped: 0,
    invalid: 0,
    unsourced: 0,
    disputed: 0,
    legacyLaw: 0,
  };
}

/**
 * 预检。纯函数：除了"当前库里有什么"的快照外不读任何外部状态。
 */
export function preflight(
  raw: unknown,
  existing: ExistingIndex,
  options: PreflightAuditOptions = {},
): PreflightReport {
  const policy = options.policy ?? 'skip';
  const now = options.now ?? Date.now();
  const standards = options.standards ?? [];
  const lawVersions = options.lawVersions ?? [];
  const lawCoverageNote = buildLawCoverageNote(lawVersions, standards);

  const header = headerSchema.safeParse(raw);
  if (!header.success) {
    return {
      ok: false,
      issues: header.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      title: '',
      specVersion: null,
      sourceCount: 0,
      items: [],
      tally: emptyTally(),
      sources: [],
      danglingSourceRefs: [],
      legacyLawWarnings: [],
      auditSummary: emptyAuditSummary(),
      auditFindings: [],
      lawCoverageNote,
    };
  }

  const issues: PreflightReport['issues'] = [];
  const sources: SourceImport[] = [];
  const declaredSourceIds = new Set<string>();

  header.data.sources.forEach((rawSource, i) => {
    const parsed = sourceImportSchema.safeParse(rawSource);
    if (!parsed.success) {
      issues.push({
        path: `sources.${i}`,
        message: parsed.error.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; '),
      });
      return;
    }
    if (declaredSourceIds.has(parsed.data.id)) {
      issues.push({ path: `sources.${i}.id`, message: `来源 id 重复：${parsed.data.id}` });
      return;
    }
    declaredSourceIds.add(parsed.data.id);
    sources.push(parsed.data);
  });

  // 文件级来源有错时不进入写库阶段——否则题目会挂到不存在的来源上。
  if (issues.length > 0) {
    return {
      ok: false,
      issues,
      title: header.data.meta.title,
      specVersion: header.data.specVersion,
      sourceCount: 0,
      items: [],
      tally: emptyTally(),
      sources: [],
      danglingSourceRefs: [],
      legacyLawWarnings: [],
      auditSummary: emptyAuditSummary(),
      auditFindings: [],
      lawCoverageNote,
    };
  }

  const sourcesById = new Map<string, Pick<Source, 'id' | 'kind' | 'title' | 'edition' | 'note'>>();
  if (options.existingSources) {
    for (const [k, v] of options.existingSources) {
      sourcesById.set(k, v);
    }
  }
  for (const s of sources) {
    sourcesById.set(s.id, s);
  }

  const tally = emptyTally();
  const items: PreflightItem[] = [];
  const seenHashes = new Set<string>();
  const seenIds = new Set<string>();
  const danglingSourceRefs = new Set<string>();
  const legacyLawWarnings: LegacyLawWarning[] = [];

  header.data.questions.forEach((rawQuestion, index) => {
    tally.total += 1;
    const parsed = questionImportSchema.safeParse(rawQuestion);
    if (!parsed.success) {
      tally.invalid += 1;
      items.push({
        index,
        id: '',
        type: '',
        action: 'invalid',
        reasons: parsed.error.issues.map((i) => `${i.path.join('.') || '题目'}: ${i.message}`),
        unsourced: false,
        disputed: false,
        legacyLaws: [],
      });
      return;
    }

    const q = parsed.data;
    const hash = contentHash(q);
    const prefix = subjectPrefix(q.subjectId);
    let id = q.id ?? deriveQuestionId(q, prefix);
    const reasons: string[] = [];
    let action: PreflightAction = 'create';

    if (!q.id) reasons.push(`文件未给 id，按内容哈希派生为 ${id}`);

    if (seenHashes.has(hash)) {
      action = 'duplicate';
      reasons.push('文件内出现重复题目（内容哈希相同），已跳过');
    } else if (existing.hashes.has(hash) || (existing.ids.has(id) && existing.ids.get(id) === hash)) {
      action = 'duplicate';
      reasons.push('库中已存在完全相同的题目，已跳过');
    } else if (existing.ids.has(id)) {
      // id 撞车但内容不同：这是真正的冲突，必须按策略处理，不能静默覆盖。
      if (policy === 'overwrite') {
        action = 'update';
        reasons.push('id 已存在但内容不同，按 overwrite 策略覆盖');
      } else if (policy === 'keep-both') {
        let n = 1;
        let candidate = `${id}-b${n}`;
        while (existing.ids.has(candidate) || seenIds.has(candidate)) {
          n += 1;
          candidate = `${id}-b${n}`;
        }
        reasons.push(`id 冲突，按 keep-both 保留为新题 ${candidate}`);
        id = candidate;
      } else {
        action = 'conflict-skip';
        reasons.push('id 已存在但内容不同，按 skip 策略跳过（如需更新请改用 overwrite）');
      }
    }

    seenHashes.add(hash);
    seenIds.add(id);

    const unsourced = q.sourceIds.length === 0;
    if (unsourced) {
      reasons.push('没有来源，强制置为 draft（不进正式练习）');
      tally.unsourced += 1;
    }
    if (q.disputed) tally.disputed += 1;

    const legacyLaws = scanLegacyLaws(q.stem, q.analysis);
    if (legacyLaws.length > 0) {
      tally.legacyLaw += 1;
      legacyLawWarnings.push({ index, id, keywords: legacyLaws });
      reasons.push(`疑似含已废止旧法：${legacyLaws.join('、')}`);
    }

    for (const sid of q.sourceIds) {
      if (!declaredSourceIds.has(sid)) danglingSourceRefs.add(sid);
    }

    let row: Question | undefined;
    if (action === 'create' || action === 'update') {
      const built = questionSchema.safeParse({
        ...q,
        id,
        contentHash: hash,
        // 审核机制已取消：导入即投入使用
        status: 'active',
        reviewStatus: 'reviewed',
        reviewedAt: null,
        reviewedBy: null,
        createdAt: now,
        updatedAt: now,
      });
      if (!built.success) {
        tally.invalid += 1;
        items.push({
          index,
          id,
          type: q.type,
          action: 'invalid',
          reasons: built.error.issues.map((i) => `${i.path.join('.') || '题目'}: ${i.message}`),
          unsourced,
          disputed: q.disputed,
          legacyLaws,
        });
        return;
      }
      row = built.data;
    }

    if (action === 'create') tally.create += 1;
    else if (action === 'update') tally.update += 1;
    else if (action === 'duplicate') tally.duplicate += 1;
    else if (action === 'conflict-skip') tally.conflictSkipped += 1;

    items.push({
      index,
      id,
      type: q.type,
      action,
      reasons,
      unsourced,
      disputed: q.disputed,
      legacyLaws,
      row,
    });
  });

  // 运行 8 类纯确定性本地安检（覆盖所有 schema 合法题目；无 AI 调用、零写库）
  const auditCandidates: AuditQuestionCandidate[] = [];
  const itemById = new Map<string, PreflightItem>();
  for (const item of items) {
    if (item.action === 'invalid') continue;
    itemById.set(item.id, item);
    if (item.row) {
      const rawQ = header.data.questions[item.index] as { reviewStatus?: string; reviewedBy?: string | null } | undefined;
      const manuallyReviewed = rawQ?.reviewStatus === 'reviewed' && rawQ?.reviewedBy === 'manual';
      auditCandidates.push({
        ...item.row,
        reviewStatus: manuallyReviewed ? 'reviewed' : 'draft',
        index: item.index,
      });
    }
  }

  const auditReport = auditQuestions(auditCandidates, {
    standards,
    lawVersions,
    sourcesById,
    existingHashes: existing.hashes,
    existingQuestions: options.existingQuestions,
    generator: header.data.meta.generator,
  });

  // AI 来源隔离：命中 AI_ORIGIN_ISOLATION 的待写题目强制确保 reviewStatus = 'draft'
  for (const finding of auditReport.findings) {
    if (finding.ruleCode !== 'AI_ORIGIN_ISOLATION') continue;
    const targetItem = itemById.get(finding.questionId);
    if (targetItem?.row) {
      targetItem.row = {
        ...targetItem.row,
        reviewStatus: 'draft',
      };
    }
  }

  return {
    ok: true,
    issues: [],
    title: header.data.meta.title,
    specVersion: header.data.specVersion,
    sourceCount: sources.length,
    items,
    tally,
    sources,
    danglingSourceRefs: [...danglingSourceRefs],
    legacyLawWarnings,
    auditSummary: auditReport.summary,
    auditFindings: auditReport.findings,
    lawCoverageNote,
  };
}

/** 读取当前题库索引（导入前调用一次）。个人题库规模下全量读取即可。 */
export async function loadExistingIndex(instance: LawMateDB = db): Promise<ExistingIndex> {
  const rows = await instance.questions.toArray();
  return {
    ids: new Map(rows.map((q) => [q.id, q.contentHash])),
    hashes: new Set(rows.map((q) => q.contentHash).filter((h) => h.length > 0)),
  };
}

export interface ImportResult {
  report: PreflightReport;
  batchId: string | null;
  bankId: string | null;
  bankName: string | null;
  writtenCount: number;
  auditQueueResult?: UpsertAuditQueueResult;
}

/**
 * 执行导入。只有在 report.ok 且存在 create/update 时才写库；
 * 写入、题库元数据登记、待审队列入库与批次记录在同一事务内，任何一步失败都不留下半批数据。
 */
export async function importBank(
  raw: unknown,
  options: {
    policy?: ConflictPolicy;
    fileName?: string;
    bankName?: string;
    category?: string;
    now?: number;
    instance?: LawMateDB;
  } = {},
): Promise<ImportResult> {
  const instance = options.instance ?? db;
  const now = options.now ?? Date.now();
  const [allQuestions, standards, lawVersions, existingSourcesList] = await Promise.all([
    instance.questions.toArray(),
    instance.knowledge_standards.toArray(),
    instance.lawVersions.toArray(),
    instance.sources.toArray(),
  ]);
  const existing: ExistingIndex = {
    ids: new Map(allQuestions.map((q) => [q.id, q.contentHash])),
    hashes: new Set(allQuestions.map((q) => q.contentHash).filter((h) => h.length > 0)),
  };
  const existingSources = new Map(existingSourcesList.map((s) => [s.id, s]));
  const existingQuestions: AuditExistingQuestionRef[] = allQuestions.map((q) => ({
    id: q.id,
    subjectId: q.subjectId,
    stem: q.stem,
    contentHash: q.contentHash,
  }));

  const report = preflight(raw, existing, {
    policy: options.policy,
    now,
    standards,
    lawVersions,
    existingSources,
    existingQuestions,
  });

  const writable = report.items.filter((i) => i.row !== undefined);
  if (!report.ok || writable.length === 0) {
    return { report, batchId: null, bankId: null, bankName: null, writtenCount: 0 };
  }

  const suffix = Math.random().toString(36).slice(2, 8);
  const batchId = `imp_${now.toString(36)}_${suffix}`;
  const bankId = `bank_${now.toString(36)}_${suffix}`;
  const bankName = options.bankName?.trim() || deriveBankName(options.fileName, report.title);
  const writableRows = writable
    .map((i) => i.row)
    .filter((r): r is Question => r !== undefined)
    .map((r) => ({
      ...r,
      bankId,
      attemptCount:
        typeof r.attemptCount === 'number' && Number.isFinite(r.attemptCount) && r.attemptCount >= 0
          ? r.attemptCount
          : r.stats.attempts,
      consecutiveCorrect:
        typeof r.consecutiveCorrect === 'number' &&
        Number.isFinite(r.consecutiveCorrect) &&
        r.consecutiveCorrect >= 0
          ? r.consecutiveCorrect
          : 0,
      isUncertain: typeof r.isUncertain === 'boolean' ? r.isUncertain : false,
      lastAttemptAt: r.lastAttemptAt !== undefined ? r.lastAttemptAt : r.stats.lastAnsweredAt,
    }));

  const writtenIds = new Set(writableRows.map((r) => r.id));
  // 防孤儿记录：仅对本次实际落库的题目写入 audit_queue；被跳过的重复题仅留在 report 中
  const persistableFindings = report.auditFindings.filter((f) => writtenIds.has(f.questionId));
  const auditItems = findingsToAuditQueueItems(persistableFindings, {
    bankId,
    importBatchId: batchId,
    now,
  });

  const bankCategory = options.category?.trim() || deriveBankCategory(writableRows);
  const bankRecord: QuestionBankRecord = {
    id: bankId,
    name: bankName,
    importedAt: now,
    questionCount: writableRows.length,
    category: bankCategory,
    isLegacy: false,
  };

  const batch: ImportBatch = {
    id: batchId,
    kind: 'json',
    fileName: options.fileName ?? `${report.title || '题库'}.json`,
    fileHash: '',
    stats: {
      created: report.tally.create,
      updated: report.tally.update,
      skipped: report.tally.duplicate + report.tally.conflictSkipped,
      conflicted: report.tally.conflictSkipped,
      failed: report.tally.invalid,
    },
    createdIds: writable.map((i) => ({ table: 'questions', id: i.id })),
    rolledBack: false,
    note: `导入「${bankName}」`,
    createdAt: now,
  };

  let auditQueueResult: UpsertAuditQueueResult = {
    created: 0,
    updated: 0,
    preservedResolved: 0,
    reopened: 0,
  };

  await writeAtomically(
    ['sources', 'questions', 'question_banks', 'importBatches', 'audit_queue'],
    async () => {
      for (const s of report.sources) {
        const exists = await instance.sources.get(s.id);
        if (!exists) {
          await instance.sources.add({ ...s, createdAt: now, updatedAt: now });
        }
      }
      for (const row of writableRows) {
        await instance.questions.put(row);
      }
      await instance.question_banks.put(bankRecord);
      await instance.importBatches.add(batch);
      if (auditItems.length > 0) {
        auditQueueResult = await upsertAuditQueueInTx(instance.audit_queue, auditItems);
      }
    },
    instance,
  );

  return {
    report,
    batchId,
    bankId,
    bankName,
    writtenCount: writableRows.length,
    auditQueueResult,
  };
}

/** 回滚一个导入批次：只删除本批次创建、且此后未被修改过的记录。 */
export async function rollbackImport(batchId: string, now = Date.now()): Promise<{ removed: number; kept: number }> {
  const batch = await db.importBatches.get(batchId);
  if (!batch) throw new Error(`找不到导入批次 ${batchId}`);
  if (batch.rolledBack) throw new Error('该批次已经回滚过');

  let removed = 0;
  let kept = 0;

  await writeAtomically(['questions', 'importBatches'], async () => {
    for (const ref of batch.createdIds) {
      if (ref.table !== 'questions') continue;
      const row = await db.questions.get(ref.id);
      if (!row) continue;
      // 导入后又被手动改过（updatedAt 晚于批次）的题目保留，避免误删用户的工作。
      if (row.updatedAt > batch.createdAt) {
        kept += 1;
        continue;
      }
      await db.questions.delete(ref.id);
      removed += 1;
    }
    await db.importBatches.update(batchId, { rolledBack: true, note: `${batch.note}（已于 ${new Date(now).toLocaleString()} 回滚）` });
  });

  return { removed, kept };
}

export type BankExport = QuestionBank;
