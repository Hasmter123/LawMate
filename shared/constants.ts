/**
 * 前后端共用的常量。
 * 该目录不得 import 任何前端模块（React / Dexie / DOM），
 * 以便将来被 Cloudflare Worker 的 AI 代理直接复用。
 */

export const APP_NAME = 'LawMate';
export const APP_VERSION = '0.1.0';
export const DB_NAME = 'lawmate';

/** 首期七门科目。code 一旦写入数据库不可更改（会被题目、知识点、卡片引用）。 */
export const SUBJECTS = [
  { code: 'criminal-law', name: '刑法', short: '刑' },
  { code: 'civil-law', name: '民法', short: '民' },
  { code: 'criminal-procedure', name: '刑事诉讼法', short: '刑诉' },
  { code: 'constitutional-law', name: '宪法', short: '宪' },
  { code: 'administrative-law', name: '行政法', short: '行' },
  { code: 'jurisprudence', name: '法理学', short: '理' },
  { code: 'chinese-legal-history', name: '中国法制史', short: '史' },
] as const;

/** 科目展示名（含未知代码的兜底）。 */
export const SUBJECT_LABELS: Record<string, string> = Object.fromEntries(
  SUBJECTS.map((s) => [s.code, s.name]),
);

export const QUESTION_TYPE_LABELS = {
  single: '单选题',
  multi: '多选题',
  indefinite: '不定项选择题',
  tf: '判断题',
} as const;

export const SOURCE_KIND_LABELS = {
  teacher_ppt: '教师课件',
  textbook: '教材',
  statute: '现行法律',
  judicial_interpretation: '司法解释',
  exam_system: '法考体系',
  ai_generated: 'AI 生成',
  personal_note: '个人笔记',
} as const;

export const KNOWLEDGE_TYPE_LABELS = {
  concept: '概念',
  feature: '特征',
  elements: '构成要件',
  conditions: '条件',
  legal_effect: '法律效果',
  exception: '例外',
  controversy: '理论争议',
  case: '案例',
} as const;

export const REVIEW_STATUS_LABELS = {
  draft: '待审核',
  reviewed: '已审核',
  rejected: '已驳回',
} as const;

export const SCORING_POLICY_LABELS = {
  'all-or-nothing': '法考口径（少选、多选、错选均不得分）',
  'per-correct-option': '每选对一个给分，错选不扣分',
  'no-wrong-option': '选对给分，一旦选错清零',
} as const;

export const SOURCE_KIND_RELIABILITY_HINT: Record<string, number> = {
  statute: 5,
  judicial_interpretation: 5,
  textbook: 4,
  exam_system: 4,
  teacher_ppt: 3,
  personal_note: 2,
  ai_generated: 1,
};

/** 默认设置（首次启动写入 settings 表）。 */
export const DEFAULT_SETTINGS = {
  scoringPolicy: 'all-or-nothing',
  dailyNewCards: 20,
  dailyReviewLimit: 200,
  masteryConsecutiveCorrect: 2,
  autoCreateCardOnWrong: true,
  theme: 'system',
} as const;

export const SETTINGS_KEY = {
  app: 'app',
  ui: 'ui',
  ai: 'ai',
} as const;
