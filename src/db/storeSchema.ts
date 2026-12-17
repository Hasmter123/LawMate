/**
 * IndexedDB 索引声明（Dexie 语法的表名字符串映射）。
 *
 * 规则（改动前必读）：
 * 1. 已发布的版本块只能新增、不能删改；结构变更一律开新 version。
 * 2. IndexedDB 合法键类型只有 number / string / Date / 二进制 / 数组。
 *    **布尔值不能建索引**，所以状态类字段统一用字符串枚举，不用 boolean。
 * 3. 多值索引用 `*` 前缀（如 *tags），用于数组字段的成员查询。
 * 4. 复合索引用 `[a+b]`，顺序即匹配顺序，查询时必须提供前缀字段。
 */

export const STORE_SCHEMA_V1 = {
  meta: 'key',
  subjects: 'id, code, order',
  chapters: 'id, subjectId, parentId, order, [subjectId+order]',
  knowledgePoints:
    'id, subjectId, chapterId, parentId, type, title, *tags, *sourceIds, status, reviewStatus, updatedAt, [subjectId+chapterId]',
  sources: 'id, kind, title, lawVersionId, reliability',
  lawVersions: 'id, lawName, effectiveFrom, status',
  questions:
    'id, subjectId, chapterId, type, status, reviewStatus, difficulty, *knowledgeIds, *sourceIds, *tags, contentHash, createdAt, [subjectId+chapterId+type], [status+reviewStatus]',
  sessions: 'id, mode, subjectId, startedAt, finishedAt',
  attempts: 'id, sessionId, questionId, verdict, createdAt, [questionId+createdAt], [sessionId]',
  wrongItems:
    'id, questionId, subjectId, status, lastWrongAt, [subjectId+status]',
  errorTags: 'id, kind, order',
  cards: 'id, refType, refId, state, dueAt, [state+dueAt], [refType+refId]',
  reviewLogs: 'id, cardId, reviewedAt, [cardId+reviewedAt]',
  importBatches: 'id, kind, fileHash, createdAt',
  aiJobs: 'id, kind, status, createdAt',
  settings: 'key',
} as const;

export type StoreSchema = Record<string, string | null>;

/**
 * v2 新增：法条与案例（知识中心的「法条 / 案例」两个 tab）。
 *
 * 法条按 `lawVersionId` 索引——条文修订后旧行不动，新增 lawVersion 再新增行；
 * `*issues` 是争点数组的多值索引，右侧争点索引靠它查。
 */
export const STORE_SCHEMA_V2: StoreSchema = {
  ...STORE_SCHEMA_V1,
  statutes: 'id, lawVersionId, lawName, articleNo, *issues, status',
  cases: 'id, year, *issues, *statuteIds',
};

/**
 * v3：主观题采分点。
 *
 * `questions.rubric` 是普通字段（不是索引），IndexedDB 无需改动任何 store 结构，
 * 但按「每个新版本写完整结构」的约定仍单独占一个版本号——这样备份里的
 * `schemaVersion` 能区分「含主观题 rubric 的库」与旧库，恢复时不至于误判。
 */
export const STORE_SCHEMA_V3: StoreSchema = {
  ...STORE_SCHEMA_V2,
};

/**
 * v4：本地题库分库管理与筛选。
 *
 * - 新增 `question_banks` 表记录每次导入的题库元信息（按 `importedAt` 倒序展示、`category` 分类）；
 * - `questions` 新增 `bankId` 索引，支持按题库范围筛选与级联删除。
 */
export const STORE_SCHEMA_V4 = {
  ...STORE_SCHEMA_V1,
  statutes: 'id, lawVersionId, lawName, articleNo, *issues, status',
  cases: 'id, year, *issues, *statuteIds',
  question_banks: 'id, importedAt, category',
  questions:
    'id, bankId, subjectId, chapterId, type, status, reviewStatus, difficulty, *knowledgeIds, *sourceIds, *tags, contentHash, createdAt, [subjectId+chapterId+type], [status+reviewStatus]',
} as const;

/**
 * v5：纯数据层兼容扩展（FSRS 复习日志预留、题库 isLegacy、题目刷题闭环字段、旧卡片 needsRefactor 识别）。
 *
 * - 严格保留全部 19 张既有表名，不 deleteObjectStore、不破坏存量索引；
 * - 新增字段均作为非索引属性原地回填（布尔值不建索引，符合 IndexedDB 规范）。
 */
export const STORE_SCHEMA_V5 = {
  ...STORE_SCHEMA_V4,
} as const;

/**
 * v6：轻量化法考知识标准中心（仅新增 2 张最小必要表，复用既有 statutes / lawVersions / cards / questions）。
 *
 * - `knowledge_standards`：PC 端生产的知识标准卡（只读消费与下游闪卡/争议口径喂料）；
 * - `audit_queue`：本地纯确定性规则引擎产出的异常待审队列，确定性主键 `${questionId}::${ruleCode}`。
 */
export const STORE_SCHEMA_V6 = {
  ...STORE_SCHEMA_V5,
  knowledge_standards:
    'id, packId, subjectId, topic, status, effectiveStatus, *tags, *statuteIds, updatedAt, [subjectId+topic]',
  audit_queue:
    'id, bankId, importBatchId, questionId, ruleCode, severity, status, createdAt, [status+severity], [bankId+status]',
} as const;
