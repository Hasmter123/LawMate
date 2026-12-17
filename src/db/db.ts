/**
 * 数据库实例：全应用唯一的写入口。
 *
 * 约定：
 * - 组件不得直接 import db 做写操作，一律走 repos/ 或 useCases/；
 * - 读操作可以直接用 db 表查询，但推荐走 repos/ 以便将来加缓存；
 * - 任何跨表写入必须用 writeAtomically()，Dexie 会在异常时自动回滚整个事务。
 */
import { DB_NAME } from '@shared/constants';
import Dexie, { type EntityTable } from 'dexie';

import type {
  AiJob,
  Attempt,
  AuditQueueItem,
  Card,
  Chapter,
  ErrorTag,
  ImportBatch,
  KnowledgePoint,
  KnowledgeStandard,
  LawVersion,
  MetaRow,
  Question,
  QuestionBankRecord,
  ReviewLog,
  Session,
  CaseEntry,
  SettingRow,
  Statute,
  Source,
  Subject,
  WrongItem,
} from '@/schemas';

import { CURRENT_SCHEMA_VERSION, migrations } from './migrations';
import type { STORE_SCHEMA_V6 } from './storeSchema';

export type TableName = keyof typeof STORE_SCHEMA_V6;

export class LawMateDB extends Dexie {
  meta!: EntityTable<MetaRow, 'key'>;
  subjects!: EntityTable<Subject, 'id'>;
  chapters!: EntityTable<Chapter, 'id'>;
  knowledgePoints!: EntityTable<KnowledgePoint, 'id'>;
  sources!: EntityTable<Source, 'id'>;
  lawVersions!: EntityTable<LawVersion, 'id'>;
  question_banks!: EntityTable<QuestionBankRecord, 'id'>;
  questions!: EntityTable<Question, 'id'>;
  sessions!: EntityTable<Session, 'id'>;
  attempts!: EntityTable<Attempt, 'id'>;
  wrongItems!: EntityTable<WrongItem, 'id'>;
  errorTags!: EntityTable<ErrorTag, 'id'>;
  cards!: EntityTable<Card, 'id'>;
  reviewLogs!: EntityTable<ReviewLog, 'id'>;
  importBatches!: EntityTable<ImportBatch, 'id'>;
  aiJobs!: EntityTable<AiJob, 'id'>;
  statutes!: EntityTable<Statute, 'id'>;
  cases!: EntityTable<CaseEntry, 'id'>;
  settings!: EntityTable<SettingRow, 'key'>;
  knowledge_standards!: EntityTable<KnowledgeStandard, 'id'>;
  audit_queue!: EntityTable<AuditQueueItem, 'id'>;

  constructor(name: string = DB_NAME) {
    super(name);
    // 迁移按 version 升序声明；Dexie 只会执行高于本地已有的版本。
    for (const m of migrations) {
      const version = this.version(m.version);
      version.stores(m.stores);
      if (m.upgrade) version.upgrade(m.upgrade);
    }
  }
}

/** 应用单例。测试中请 new LawMateDB('test-xxx') 使用独立库，避免互相污染。 */
export const db = new LawMateDB();

/**
 * 打开数据库并保证 meta 表记录当前结构版本。
 * 应用启动时调用一次；失败应向上抛出，由启动页展示错误而不是静默降级。
 */
export async function openDb(instance: LawMateDB = db): Promise<void> {
  await instance.open();
  const row = await instance.meta.get('schemaVersion');
  if (!row || row.value !== CURRENT_SCHEMA_VERSION) {
    await instance.meta.put({
      key: 'schemaVersion',
      value: CURRENT_SCHEMA_VERSION,
      updatedAt: Date.now(),
    });
  }
}

/**
 * 原子写入：所有操作要么全部生效，要么全部回滚。
 * @param tableNames 本事务会写入的表（必须显式列出，Dexie 靠它加锁）
 * @param run 事务体，只允许操作上面列出的表
 */
export async function writeAtomically<T>(
  tableNames: readonly TableName[],
  run: () => Promise<T> | T,
  instance: LawMateDB = db,
): Promise<T> {
  if (tableNames.length === 0) {
    throw new Error('writeAtomically 需要至少一张表，否则事务没有任何意义');
  }
  const tables = tableNames.map((name) => instance.table(name));
  return instance.transaction('rw', tables, async () => run());
}

export async function closeDb(instance: LawMateDB = db): Promise<void> {
  instance.close();
}

/** 仅用于测试与"重置本机数据"功能。 */
export async function deleteDb(instance: LawMateDB = db): Promise<void> {
  await instance.delete();
}

export { CURRENT_SCHEMA_VERSION };
