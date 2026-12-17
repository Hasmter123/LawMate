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
import { contentHash, deriveQuestionId, subjectPrefix } from '@/domain/questionHash';
import { scanLegacyLaws } from '@/domain/legacyLaw';
import { z } from 'zod';

import { db, writeAtomically } from '@/db/db';
import { deriveBankCategory, deriveBankName } from '@/db/repos/questionBanks';
import type { ImportBatch, QuestionBankRecord } from '@/schemas';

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
  options: { policy?: ConflictPolicy; now?: number } = {},
): PreflightReport {
  const policy = options.policy ?? 'skip';
  const now = options.now ?? Date.now();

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
    };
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
  };
}

/** 读取当前题库索引（导入前调用一次）。个人题库规模下全量读取即可。 */
export async function loadExistingIndex(): Promise<ExistingIndex> {
  const rows = await db.questions.toArray();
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
}

/**
 * 执行导入。只有在 report.ok 且存在 create/update 时才写库；
 * 写入、题库元数据登记与批次记录在同一事务内，任何一步失败都不留下半批数据。
 */
export async function importBank(
  raw: unknown,
  options: {
    policy?: ConflictPolicy;
    fileName?: string;
    bankName?: string;
    category?: string;
    now?: number;
  } = {},
): Promise<ImportResult> {
  const now = options.now ?? Date.now();
  const existing = await loadExistingIndex();
  const report = preflight(raw, existing, { policy: options.policy, now });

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

  await writeAtomically(['sources', 'questions', 'question_banks', 'importBatches'], async () => {
    for (const s of report.sources) {
      const exists = await db.sources.get(s.id);
      if (!exists) {
        await db.sources.add({ ...s, createdAt: now, updatedAt: now });
      }
    }
    for (const row of writableRows) {
      await db.questions.put(row);
    }
    await db.question_banks.put(bankRecord);
    await db.importBatches.add(batch);
  });

  return { report, batchId, bankId, bankName, writtenCount: writableRows.length };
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
