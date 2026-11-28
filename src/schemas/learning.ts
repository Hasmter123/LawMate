/** 练习会话、作答记录、错题条目。 */
import { z } from 'zod';

import {
  attemptVerdictSchema,
  epochMsSchema,
  idSchema,
  optionKeySchema,
  scoringPolicySchema,
  sessionModeSchema,
  subjectCodeSchema,
} from './common';
import { rubricVerdictSchema } from './rubric';

const sessionStatsSchema = z.object({
  answered: z.number().int().nonnegative().default(0),
  correct: z.number().int().nonnegative().default(0),
  wrong: z.number().int().nonnegative().default(0),
  skipped: z.number().int().nonnegative().default(0),
});

export const sessionSchema = z.object({
  id: idSchema,
  mode: sessionModeSchema,
  subjectId: subjectCodeSchema.nullable().default(null),
  questionIds: z.array(idSchema).min(1),
  /** 会话开始时锁定的评分口径：事后改设置不得改写历史成绩。 */
  scoringPolicy: scoringPolicySchema,
  config: z
    .object({
      shuffleQuestions: z.boolean().default(false),
      shuffleOptions: z.boolean().default(false),
      instantFeedback: z.boolean().default(false),
      timeLimitSec: z.number().int().positive().nullable().default(null),
    })
    .default({
      shuffleQuestions: false,
      shuffleOptions: false,
      instantFeedback: false,
      timeLimitSec: null,
    }),
  stats: sessionStatsSchema.default({ answered: 0, correct: 0, wrong: 0, skipped: 0 }),
  startedAt: epochMsSchema,
  finishedAt: epochMsSchema.nullable().default(null),
  createdAt: epochMsSchema,
  updatedAt: epochMsSchema,
});
export type Session = z.infer<typeof sessionSchema>;

export const attemptSchema = z.object({
  id: idSchema,
  sessionId: idSchema,
  questionId: idSchema,
  /** 作答时的题目内容哈希：题干/答案被订正后可识别"历史记录基于旧版本"。 */
  questionVersionHash: z.string().trim().max(64).default(''),
  selectedKeys: z.array(optionKeySchema).default([]),
  verdict: attemptVerdictSchema,
  /** 便于阅读的派生字段；统计一律以 verdict 为准，避免两套真相。 */
  isCorrect: z.boolean(),
  /** 得分率 0–1，支持部分给分口径。 */
  scoreAwarded: z.number().min(0).max(1).default(0),
  elapsedMs: z.number().int().nonnegative().default(0),
  answerChanges: z.number().int().nonnegative().default(0),
  errorTags: z.array(idSchema).default([]),
  /** 自评把握度：1 猜、2 犹豫、3 确定。用于区分"会但错"与"蒙对"。 */
  confidence: z.union([z.literal(1), z.literal(2), z.literal(3)]).nullable().default(null),
  /**
   * 主观题的三段论采分点自评明细。客观题恒为空数组。
   * 落库的是**当时的实得分**，rubric 事后改动不会篡改历史成绩。
   */
  rubricVerdicts: z.array(rubricVerdictSchema).default([]),
  createdAt: epochMsSchema,
});
export type Attempt = z.infer<typeof attemptSchema>;

export const wrongItemSchema = z.object({
  id: idSchema,
  questionId: idSchema,
  subjectId: subjectCodeSchema,
  knowledgeIds: z.array(idSchema).default([]),
  wrongCount: z.number().int().min(1),
  consecutiveCorrect: z.number().int().nonnegative().default(0),
  firstWrongAt: epochMsSchema,
  lastWrongAt: epochMsSchema,
  /** 用字符串而非 boolean：IndexedDB 无法索引布尔值。 */
  status: z.enum(['open', 'mastered', 'ignored']).default('open'),
  note: z.string().trim().max(500).default(''),
});
export type WrongItem = z.infer<typeof wrongItemSchema>;
