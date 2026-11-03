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
});
export type AppSettings = z.infer<typeof appSettingsSchema>;
