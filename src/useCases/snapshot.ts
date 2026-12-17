/**
 * 全量快照导出与兼容恢复（纯数据层，无任何 UI 依赖）。
 *
 * 兼容能力：
 * 1. 导出全部 19 张表（含 `question_banks`、`questions`、`cards`、`reviewLogs`），标注 `schemaVersion: CURRENT_SCHEMA_VERSION`；
 * 2. 恢复时兼容旧版（v1–v4）导出 JSON：
 *    - 兼容外部/旧命名别名（`review_logs` → `reviewLogs`、`flashcards` → `cards`）；
 *    - 若旧备份不含 `question_banks` 或题目缺少 `bankId`，自动归入 `legacy_default`（`isLegacy: true`）并回填 `questionCount`；
 *    - 同步补齐题目刷题闭环字段、记忆卡 `cardType` / `needsRefactor`、以及复习日志 FSRS 预留字段；
 * 3. 全程经 `writeAtomically()` 单事务落库，任何异常自动回滚不损原库。
 */
import { CURRENT_SCHEMA_VERSION, db, writeAtomically, type LawMateDB, type TableName } from '@/db/db';
import { detectCardNeedsRefactor } from '@/domain/cardRefactor';
import { LEGACY_DEFAULT_BANK_ID, LEGACY_DEFAULT_BANK_NAME } from '@/schemas';
import { SUBJECT_LABELS } from '@shared/constants';

export interface LawMateSnapshot {
  app: 'lawmate';
  schemaVersion: number | null;
  exportedAt: string | null;
  tables: Record<string, unknown[]>;
}

export interface RestoreSnapshotResult {
  restoredTables: Array<{ name: string; count: number }>;
  skippedTables: string[];
  totalRows: number;
  normalizedLegacyBank: boolean;
}

const TABLE_ALIASES: Record<string, string> = {
  review_logs: 'reviewLogs',
  flashcards: 'cards',
};

export function parseSnapshotPayload(raw: unknown): LawMateSnapshot {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('文件内容不是一个 JSON 对象');
  }
  const obj = raw as Record<string, unknown>;
  if (obj.app !== 'lawmate') {
    throw new Error('缺少 app:"lawmate"，这不是 LawMate 的快照文件');
  }
  const tables = obj.tables;
  if (typeof tables !== 'object' || tables === null || Array.isArray(tables)) {
    throw new Error('快照缺少 tables 对象');
  }

  const normalizedTables: Record<string, unknown[]> = {};
  for (const [rawName, list] of Object.entries(tables as Record<string, unknown>)) {
    if (!Array.isArray(list)) {
      throw new Error(`快照里的表 ${rawName} 不是行数组`);
    }
    const canonicalName = TABLE_ALIASES[rawName] ?? rawName;
    if (normalizedTables[canonicalName] === undefined || rawName === canonicalName) {
      normalizedTables[canonicalName] = list;
    }
  }

  return {
    app: 'lawmate',
    schemaVersion: typeof obj.schemaVersion === 'number' ? obj.schemaVersion : null,
    exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : null,
    tables: normalizedTables,
  };
}

/** 导出本机全部 IndexedDB 表为标准 LawMate 快照对象。 */
export async function exportFullSnapshot(
  instance: LawMateDB = db,
  now = Date.now(),
): Promise<LawMateSnapshot> {
  const tables: Record<string, unknown[]> = {};
  for (const table of instance.tables) {
    tables[table.name] = await table.toArray();
  }
  return {
    app: 'lawmate',
    schemaVersion: CURRENT_SCHEMA_VERSION,
    exportedAt: new Date(now).toISOString(),
    tables,
  };
}

/**
 * 原子恢复全量快照，并对旧版（v1–v4）备份自动执行幂等后置规范化。
 */
export async function restoreFullSnapshot(
  raw: unknown,
  instance: LawMateDB = db,
  now = Date.now(),
): Promise<RestoreSnapshotResult> {
  const snapshot = parseSnapshotPayload(raw);
  const localTableNames = instance.tables.map((t) => t.name);
  const targetNames = localTableNames.filter((n) => snapshot.tables[n] !== undefined);
  const skippedTables = Object.keys(snapshot.tables).filter((n) => !localTableNames.includes(n));

  if (targetNames.length === 0) {
    throw new Error('快照里没有本机任何一张表的数据，已停止');
  }

  // 后置规范化可能会写 question_banks / questions / cards / reviewLogs / meta，一并纳入事务锁
  const txTableSet = new Set<TableName>(targetNames as TableName[]);
  if (txTableSet.has('questions')) txTableSet.add('question_banks');
  txTableSet.add('meta');

  const restoredTables: Array<{ name: string; count: number }> = [];
  let normalizedLegacyBank = false;

  await writeAtomically(
    [...txTableSet],
    async () => {
      for (const name of targetNames) {
        const rows = snapshot.tables[name];
        if (!rows) continue;
        const table = instance.table(name);
        await table.clear();
        if (rows.length > 0) {
          await table.bulkPut(rows);
        }
        restoredTables.push({ name, count: rows.length });
      }

      // 兼容旧版快照：若恢复了 questions，则幂等补齐 bankId、刷题闭环字段与 legacy_default 题库
      if (txTableSet.has('questions')) {
        let legacyCount = 0;
        let earliestAt = Number.POSITIVE_INFINITY;
        const legacySubjects = new Set<string>();

        await instance.questions.toCollection().modify(
          (q: {
            bankId?: string;
            subjectId?: string;
            createdAt?: number;
            stats?: { attempts?: number; lastAnsweredAt?: number | null };
            attemptCount?: number;
            consecutiveCorrect?: number;
            isUncertain?: boolean;
            lastAttemptAt?: number | null;
          }) => {
            if (!q.bankId) q.bankId = LEGACY_DEFAULT_BANK_ID;
            if (q.attemptCount === undefined) q.attemptCount = q.stats?.attempts ?? 0;
            if (q.consecutiveCorrect === undefined) q.consecutiveCorrect = 0;
            if (q.isUncertain === undefined) q.isUncertain = false;
            if (q.lastAttemptAt === undefined) q.lastAttemptAt = q.stats?.lastAnsweredAt ?? null;
            if (q.bankId === LEGACY_DEFAULT_BANK_ID) {
              legacyCount += 1;
              if (typeof q.createdAt === 'number' && q.createdAt < earliestAt) {
                earliestAt = q.createdAt;
              }
              if (q.subjectId) legacySubjects.add(q.subjectId);
            }
          },
        );

        await instance.question_banks.toCollection().modify((b: { id?: string; isLegacy?: boolean }) => {
          if (b.isLegacy === undefined) b.isLegacy = b.id === LEGACY_DEFAULT_BANK_ID;
        });

        if (legacyCount > 0) {
          const existingLegacy = await instance.question_banks.get(LEGACY_DEFAULT_BANK_ID);
          if (!existingLegacy) {
            normalizedLegacyBank = true;
            const onlySubj = legacySubjects.size === 1 ? [...legacySubjects][0] : undefined;
            await instance.question_banks.put({
              id: LEGACY_DEFAULT_BANK_ID,
              name: LEGACY_DEFAULT_BANK_NAME,
              importedAt: Number.isFinite(earliestAt) ? earliestAt : now,
              questionCount: legacyCount,
              category: onlySubj ? (SUBJECT_LABELS[onlySubj] ?? '综合') : '综合',
              isLegacy: true,
            });
          } else {
            await instance.question_banks.update(LEGACY_DEFAULT_BANK_ID, {
              isLegacy: true,
              questionCount: legacyCount,
            });
          }
        }
      }

      // 兼容旧版卡片快照：补齐 cardType 与 needsRefactor，绝不覆盖 SM-2 进度
      if (txTableSet.has('cards')) {
        await instance.cards.toCollection().modify(
          (c: {
            cardType?: 'standard' | 'cloze';
            front?: string;
            back?: string;
            frontTitle?: string;
            needsRefactor?: boolean;
          }) => {
            if (!c.cardType) c.cardType = 'standard';
            if (c.needsRefactor === undefined) {
              c.needsRefactor = detectCardNeedsRefactor({
                cardType: c.cardType,
                front: c.front ?? '',
                back: c.back ?? '',
                frontTitle: c.frontTitle,
              });
            }
          },
        );
      }

      // 兼容旧版复习日志快照：补齐 FSRS 预留字段
      if (txTableSet.has('reviewLogs')) {
        const MS_PER_DAY = 86_400_000;
        await instance.reviewLogs.toCollection().modify(
          (log: {
            prevState?: string;
            prevDueAt?: number;
            reviewedAt?: number;
            intervalDays?: number;
            state?: string;
            elapsedDays?: number;
            scheduledDays?: number;
          }) => {
            if (!log.state && log.prevState) log.state = log.prevState;
            if (log.scheduledDays === undefined) log.scheduledDays = log.intervalDays ?? 0;
            if (log.elapsedDays === undefined) {
              const diffMs = Math.max(
                0,
                (log.reviewedAt ?? 0) - (log.prevDueAt ?? log.reviewedAt ?? 0),
              );
              log.elapsedDays = Number((diffMs / MS_PER_DAY).toFixed(4));
            }
          },
        );
      }

      await instance.meta.put({
        key: 'schemaVersion',
        value: CURRENT_SCHEMA_VERSION,
        updatedAt: now,
      });
    },
    instance,
  );

  return {
    restoredTables,
    skippedTables,
    totalRows: restoredTables.reduce((sum, r) => sum + r.count, 0),
    normalizedLegacyBank,
  };
}
