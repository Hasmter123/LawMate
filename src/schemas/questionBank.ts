/**
 * 题库 JSON 规范 v1 —— 对外交换格式，与内部实体分离。
 *
 * 设计原则：
 * 1. 一个文件 = 一批同源题目 + 它们引用的来源，可独立导入、独立回滚。
 * 2. 规范版本固定为字面量，将来升级走 specVersion=2 的新 schema，旧文件仍可读。
 * 3. 校验只保证"结构自洽"；跨文件引用（sourceIds 指向库里已有来源）、重复题、
 *    答案争议等语义问题由导入器（阶段 1 T1.2）另行报告，不在此处臆断。
 */
import { z } from 'zod';

import { questionImportSchema } from './question';
import { sourceImportSchema } from './source';
import { epochMsSchema, idSchema, subjectCodeSchema } from './common';

export const QUESTION_BANK_SPEC = 'lawmate.questionbank';
export const QUESTION_BANK_SPEC_VERSION = 1;

export const LEGACY_DEFAULT_BANK_ID = 'legacy_default';
export const LEGACY_DEFAULT_BANK_NAME = '历史默认题库';

/**
 * 本地题库元数据记录（存放在 IndexedDB `question_banks` 表）。
 * 每次 JSON 导入生成一条记录；旧库升级时自动把存量题目归入 `legacy_default`。
 */
export const questionBankRecordSchema = z.object({
  id: z.string().trim().min(1).max(120),
  name: z.string().trim().min(1).max(120),
  importedAt: epochMsSchema,
  questionCount: z.number().int().nonnegative().default(0),
  category: z.string().trim().min(1).max(40).default('综合'),
  /** 区分旧库迁移生成的历史默认题库（legacy_default）与用户主动导入题库。 */
  isLegacy: z.boolean().optional(),
});
export type QuestionBankRecord = z.infer<typeof questionBankRecordSchema>;

export const questionBankSchema = z
  .object({
    spec: z.literal(QUESTION_BANK_SPEC),
    specVersion: z.literal(QUESTION_BANK_SPEC_VERSION),
    meta: z.object({
      title: z.string().trim().min(1).max(120),
      subjectCode: subjectCodeSchema.optional(),
      /** ISO 8601（含时区），仅作人读标识，不参与逻辑。 */
      exportedAt: z.string().trim().max(40).default(''),
      generator: z.string().trim().max(60).default(''),
      note: z.string().trim().max(500).default(''),
    }),
    sources: z.array(sourceImportSchema).default([]),
    questions: z.array(questionImportSchema).min(1),
  })
  .superRefine((bank, ctx) => {
    const seenSources = new Set<string>();
    bank.sources.forEach((s, i) => {
      if (seenSources.has(s.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['sources', i, 'id'],
          message: `来源 id 重复：${s.id}`,
        });
      }
      seenSources.add(s.id);
    });

    const seenQuestions = new Set<string>();
    bank.questions.forEach((q, i) => {
      if (q.id === undefined) return;
      if (seenQuestions.has(q.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['questions', i, 'id'],
          message: `题目 id 重复：${q.id}`,
        });
      }
      seenQuestions.add(q.id);
    });

    // 同一文件内重复声明同一来源 id 已拦截；此处再拦"题目引用了文件内不存在的来源"，
    // 但要允许引用库中已存在的来源，因此只对形如 src_ 前缀的本地来源做严格检查。
    const declared = seenSources;
    bank.questions.forEach((q, i) => {
      (q.sourceIds ?? []).forEach((sid, j) => {
        if (sid.startsWith('src_') && declared.size > 0 && !declared.has(sid)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['questions', i, 'sourceIds', j],
            message: `引用的来源 ${sid} 未在本文件 sources 中声明`,
          });
        }
      });
    });
  });
export type QuestionBank = z.infer<typeof questionBankSchema>;

/** 解析结果的统一形态，供导入器与 UI 复用。 */
export type ParseResult<T> =
  | { ok: true; data: T }
  | { ok: false; issues: { path: string; message: string }[] };

export function parseQuestionBank(input: unknown): ParseResult<QuestionBank> {
  const result = questionBankSchema.safeParse(input);
  if (result.success) return { ok: true, data: result.data };
  return {
    ok: false,
    issues: result.error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    })),
  };
}

export { idSchema };
