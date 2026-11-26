/** 应用设置（settings 表中 key='app' 的那一行）。 */
import { z } from 'zod';

import { DEFAULT_SETTINGS } from '@shared/constants';
import { scoringPolicySchema } from './common';

export const appSettingsSchema = z.object({
  scoringPolicy: scoringPolicySchema.default(DEFAULT_SETTINGS.scoringPolicy),
  dailyNewCards: z.number().int().min(0).max(500).default(DEFAULT_SETTINGS.dailyNewCards),
  dailyReviewLimit: z.number().int().min(0).max(2000).default(DEFAULT_SETTINGS.dailyReviewLimit),
  masteryConsecutiveCorrect: z
    .number()
    .int()
    .min(1)
    .max(10)
    .default(DEFAULT_SETTINGS.masteryConsecutiveCorrect),
  autoCreateCardOnWrong: z.boolean().default(DEFAULT_SETTINGS.autoCreateCardOnWrong),
  theme: z.enum(['system', 'light', 'dark']).default(DEFAULT_SETTINGS.theme),
  /**
   * 考试日期，形如 2027-06-15。用字符串而不是时间戳：它表示"某一天"，
   * 不是某个瞬间，存时间戳会带进时区偏移，跨时区看就变成前一天。
   */
  examDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, '考试日期格式应为 YYYY-MM-DD')
    .nullable()
    .default(DEFAULT_SETTINGS.examDate),
  /** 每日刷题上限，0 表示不限。 */
  dailyQuestionLimit: z
    .number()
    .int()
    .min(0)
    .max(500)
    .default(DEFAULT_SETTINGS.dailyQuestionLimit),
});
export type AppSettings = z.infer<typeof appSettingsSchema>;
