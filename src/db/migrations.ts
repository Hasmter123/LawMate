/**
 * 数据库迁移表 —— **只允许追加，禁止修改历史项**。
 *
 * 为什么：已发布版本的结构块一旦被改写，用户库的历史版本号与结构会错位，
 * Dexie 会跳过 upgrade 或重复执行，造成不可逆的数据损坏。
 * 新增字段/索引的正确做法：在数组末尾追加 `{ version: N+1, stores: {...}, upgrade }`，
 * 其中 stores 写 **完整** 结构（Dexie 以最新声明为准），upgrade 只做数据搬移。
 */
import type { Transaction } from 'dexie';

import { detectCardNeedsRefactor } from '@/domain/cardRefactor';
import { LEGACY_DEFAULT_BANK_ID, LEGACY_DEFAULT_BANK_NAME } from '@/schemas';
import { SUBJECT_LABELS } from '@shared/constants';
import {
  STORE_SCHEMA_V1,
  STORE_SCHEMA_V2,
  STORE_SCHEMA_V3,
  STORE_SCHEMA_V4,
  STORE_SCHEMA_V5,
  STORE_SCHEMA_V6,
  type StoreSchema,
} from './storeSchema';

export interface Migration {
  version: number;
  /** 该版本生效后的完整表结构。null 表示删除该表。 */
  stores: StoreSchema;
  /** 数据迁移逻辑，必须幂等：中断重跑不得产生重复数据。 */
  upgrade?: (tx: Transaction) => Promise<void> | void;
  note: string;
}

export const migrations: readonly Migration[] = [
  {
    version: 1,
    stores: { ...STORE_SCHEMA_V1 },
    note: '阶段 0 初始结构：题目、知识点、来源、作答、错题、卡片、导入批次、AI 审计、设置',
  },
  {
    version: 2,
    stores: { ...STORE_SCHEMA_V2 },
    note: '知识中心法条/案例：新增 statutes、cases 两张表（只加表，不动既有数据）',
  },
  {
    version: 3,
    stores: { ...STORE_SCHEMA_V3 },
    note: '主观题：questions 新增可选 rubric（三段论采分点）字段；无索引变更，upgrade 为空',
  },
  {
    version: 4,
    stores: { ...STORE_SCHEMA_V4 },
    async upgrade(tx) {
      const questionsTable = tx.table('questions');
      const banksTable = tx.table('question_banks');

      const allQuestions = (await questionsTable.toArray()) as Array<{
        id: string;
        bankId?: string;
        subjectId?: string;
        createdAt?: number;
      }>;

      let legacyCount = 0;
      let earliestAt = Number.POSITIVE_INFINITY;
      const legacySubjects = new Set<string>();

      await questionsTable.toCollection().modify((q: { bankId?: string }) => {
        if (!q.bankId) {
          q.bankId = LEGACY_DEFAULT_BANK_ID;
        }
      });

      for (const q of allQuestions) {
        if (!q.bankId || q.bankId === LEGACY_DEFAULT_BANK_ID) {
          legacyCount += 1;
          if (typeof q.createdAt === 'number' && q.createdAt < earliestAt) {
            earliestAt = q.createdAt;
          }
          if (q.subjectId) legacySubjects.add(q.subjectId);
        }
      }

      const existingLegacy = await banksTable.get(LEGACY_DEFAULT_BANK_ID);
      if (!existingLegacy) {
        const singleSubject =
          legacySubjects.size === 1 ? [...legacySubjects][0] : undefined;
        const category = singleSubject
          ? (SUBJECT_LABELS[singleSubject] ?? '综合')
          : '综合';
        await banksTable.put({
          id: LEGACY_DEFAULT_BANK_ID,
          name: LEGACY_DEFAULT_BANK_NAME,
          importedAt: Number.isFinite(earliestAt) ? earliestAt : Date.now(),
          questionCount: legacyCount,
          category,
        });
      } else if (legacyCount > 0 && existingLegacy.questionCount !== legacyCount) {
        await banksTable.update(LEGACY_DEFAULT_BANK_ID, {
          questionCount: legacyCount,
        });
      }
    },
    note: '本地题库管理：新增 question_banks 表与 questions.bankId 索引，存量未绑定题目自动归入 legacy_default（历史默认题库）',
  },
  {
    version: 5,
    stores: { ...STORE_SCHEMA_V5 },
    async upgrade(tx) {
      const questionsTable = tx.table('questions');
      const banksTable = tx.table('question_banks');
      const cardsTable = tx.table('cards');
      const reviewLogsTable = tx.table('reviewLogs');
      const wrongItemsTable = tx.table('wrongItems');

      // 1. 构建错题连对映射，用于回填 questions.consecutiveCorrect
      const wrongRows = (await wrongItemsTable.toArray()) as Array<{
        questionId?: string;
        consecutiveCorrect?: number;
      }>;
      const consecutiveByQId = new Map<string, number>();
      for (const w of wrongRows) {
        if (w.questionId && typeof w.consecutiveCorrect === 'number') {
          consecutiveByQId.set(w.questionId, w.consecutiveCorrect);
        }
      }

      // 2. 题目表原地回填 bankId 与刷题闭环字段（attemptCount / consecutiveCorrect / isUncertain / lastAttemptAt）
      let legacyCount = 0;
      let earliestAt = Number.POSITIVE_INFINITY;
      const legacySubjects = new Set<string>();

      await questionsTable.toCollection().modify(
        (q: {
          id?: string;
          bankId?: string;
          subjectId?: string;
          createdAt?: number;
          stats?: { attempts?: number; correct?: number; lastAnsweredAt?: number | null };
          attemptCount?: number;
          consecutiveCorrect?: number;
          isUncertain?: boolean;
          lastAttemptAt?: number | null;
        }) => {
          if (!q.bankId) q.bankId = LEGACY_DEFAULT_BANK_ID;
          if (q.attemptCount === undefined) q.attemptCount = q.stats?.attempts ?? 0;
          if (q.consecutiveCorrect === undefined) {
            q.consecutiveCorrect = (q.id ? consecutiveByQId.get(q.id) : undefined) ?? 0;
          }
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

      // 3. 题库表补齐 isLegacy 标识，并幂等保证 legacy_default 记录准确
      await banksTable.toCollection().modify((b: { id?: string; isLegacy?: boolean }) => {
        if (b.isLegacy === undefined) {
          b.isLegacy = b.id === LEGACY_DEFAULT_BANK_ID;
        }
      });

      const existingLegacy = await banksTable.get(LEGACY_DEFAULT_BANK_ID);
      if (!existingLegacy) {
        const singleSubject =
          legacySubjects.size === 1 ? [...legacySubjects][0] : undefined;
        const category = singleSubject
          ? (SUBJECT_LABELS[singleSubject] ?? '综合')
          : '综合';
        await banksTable.put({
          id: LEGACY_DEFAULT_BANK_ID,
          name: LEGACY_DEFAULT_BANK_NAME,
          importedAt: Number.isFinite(earliestAt) ? earliestAt : Date.now(),
          questionCount: legacyCount,
          category,
          isLegacy: true,
        });
      } else {
        await banksTable.update(LEGACY_DEFAULT_BANK_ID, {
          isLegacy: true,
          questionCount: legacyCount,
        });
      }

      // 4. 记忆卡表原地回填 cardType 与 needsRefactor（保留全部 SM-2 调度与旧文本字段）
      await cardsTable.toCollection().modify(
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

      // 5. 复习日志表原地回填 FSRS 预留字段（state / elapsedDays / scheduledDays）
      const MS_PER_DAY = 86_400_000;
      await reviewLogsTable.toCollection().modify(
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
            const diffMs = Math.max(0, (log.reviewedAt ?? 0) - (log.prevDueAt ?? log.reviewedAt ?? 0));
            log.elapsedDays = Number((diffMs / MS_PER_DAY).toFixed(4));
          }
        },
      );
    },
    note: '纯数据层兼容升级：question_banks 补 isLegacy，questions 补刷题闭环字段，cards 补 cardType/needsRefactor，reviewLogs 补 FSRS 预留字段',
  },
  {
    version: 6,
    stores: { ...STORE_SCHEMA_V6 },
    note: '轻量化法考知识标准中心：新增 knowledge_standards 与 audit_queue 两张表（只加表，不动既有 19 张表数据）',
  },
];

export const CURRENT_SCHEMA_VERSION = migrations[migrations.length - 1]?.version ?? 0;
