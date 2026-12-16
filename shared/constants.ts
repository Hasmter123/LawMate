/**
 * 前后端共用的常量。
 * 该目录不得 import 任何前端模块（React / Dexie / DOM），
 * 以便将来被 Cloudflare Worker 的 AI 代理直接复用。
 */

export const APP_NAME = '法研';
export const APP_VERSION = '0.1.0';
export const DB_NAME = 'lawmate';

/** 科目清单。code 一旦写入数据库不可更改（会被题目、知识点、卡片引用）。 */
export const SUBJECTS = [
  { code: 'criminal-law', name: '刑法', short: '刑' },
  { code: 'civil-law', name: '民法', short: '民' },
  { code: 'criminal-procedure', name: '刑事诉讼法', short: '刑诉' },
  { code: 'constitutional-law', name: '宪法', short: '宪' },
  { code: 'administrative-law', name: '行政法', short: '行' },
  { code: 'jurisprudence', name: '法理学', short: '理' },
  { code: 'chinese-legal-history', name: '中国法制史', short: '史' },
  { code: 'maogai', name: '毛泽东思想和中国特色社会主义理论体系概论', short: '毛' },
  // 以下四科为导入 LawBench 法考题库时新增（2026-11-28）。
  // 原八科是本科一年级课程骨架，容不下商经、民诉、国际法、知产 —— 硬塞会让题库筛选失真。
  // 规则不变：code 一旦写进题库就不能改，只能新增。
  { code: 'civil-procedure', name: '民事诉讼法', short: '民诉' },
  { code: 'commercial-law', name: '商法经济法', short: '商' },
  { code: 'intellectual-property', name: '知识产权法', short: '知' },
  { code: 'international-law', name: '国际法', short: '际' },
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
  subjective: '主观题',
  recite: '法条背诵',
} as const;

/**
 * 章节骨架（按本科教材 + 法考大纲的通行分法）。
 *
 * 为什么写死在前端常量里：章节是"稳定坐标"，题目的 chapterId 直接引用这些 code。
 * 一旦某个 code 写进题库就不能再改，只能新增——与科目 code 同一规则。
 * 这里只放"章"这一层，节/目等更细的层级留给知识点表（knowledgeNodes）承担。
 */
export const CHAPTERS: Record<string, { code: string; name: string }[]> = {
  'criminal-law': [
    { code: 'crm-01', name: '刑法基本原则与效力' },
    { code: 'crm-02', name: '犯罪构成' },
    { code: 'crm-03', name: '故意犯罪的停止形态' },
    { code: 'crm-04', name: '共同犯罪' },
    { code: 'crm-05', name: '正当行为' },
    { code: 'crm-06', name: '刑罚论' },
    { code: 'crm-07', name: '分则：人身权利犯罪' },
    { code: 'crm-08', name: '分则：财产犯罪' },
    { code: 'crm-09', name: '分则：公共安全与职务犯罪' },
  ],
  'civil-law': [
    { code: 'civ-01', name: '总则：民事主体与行为能力' },
    { code: 'civ-02', name: '总则：意思表示与代理' },
    { code: 'civ-03', name: '总则：诉讼时效与期间' },
    { code: 'civ-04', name: '物权' },
    { code: 'civ-05', name: '合同' },
    { code: 'civ-06', name: '人格权' },
    { code: 'civ-07', name: '婚姻家庭' },
    { code: 'civ-08', name: '继承' },
    { code: 'civ-09', name: '侵权责任' },
  ],
  'criminal-procedure': [
    { code: 'cpp-01', name: '基本原则与专门机关' },
    { code: 'cpp-02', name: '管辖与回避' },
    { code: 'cpp-03', name: '辩护与代理' },
    { code: 'cpp-04', name: '强制措施' },
    { code: 'cpp-05', name: '侦查与审查起诉' },
    { code: 'cpp-06', name: '审判程序' },
    { code: 'cpp-07', name: '执行与特别程序' },
  ],
  'constitutional-law': [
    { code: 'con-01', name: '宪法基本理论' },
    { code: 'con-02', name: '国家基本制度' },
    { code: 'con-03', name: '公民基本权利与义务' },
    { code: 'con-04', name: '国家机构' },
    { code: 'con-05', name: '宪法实施与监督' },
  ],
  'administrative-law': [
    { code: 'adm-01', name: '行政法基本原则' },
    { code: 'adm-02', name: '行政行为：许可、处罚、强制' },
    { code: 'adm-03', name: '行政复议' },
    { code: 'adm-04', name: '行政诉讼受案范围与管辖' },
    { code: 'adm-05', name: '行政诉讼程序与判决' },
    { code: 'adm-06', name: '国家赔偿' },
  ],
  jurisprudence: [
    { code: 'jur-01', name: '法的概念与要素' },
    { code: 'jur-02', name: '法的效力与渊源' },
    { code: 'jur-03', name: '法律关系' },
    { code: 'jur-04', name: '法的运行：立法、执法、司法' },
    { code: 'jur-05', name: '法律解释与推理' },
    { code: 'jur-06', name: '法治与法治理念' },
  ],
  'chinese-legal-history': [
    { code: 'clh-01', name: '夏商周法制' },
    { code: 'clh-02', name: '秦汉法制' },
    { code: 'clh-03', name: '魏晋至隋唐法制' },
    { code: 'clh-04', name: '宋元明清法制' },
    { code: 'clh-05', name: '清末修律与民国法制' },
    { code: 'clh-06', name: '革命根据地法制' },
  ],
  maogai: [
    { code: 'mgs-01', name: '马克思主义中国化的历史进程与理论成果' },
    { code: 'mgs-02', name: '毛泽东思想' },
    { code: 'mgs-03', name: '邓小平理论' },
    { code: 'mgs-04', name: '“三个代表”重要思想' },
    { code: 'mgs-05', name: '科学发展观' },
    { code: 'mgs-06', name: '习近平新时代中国特色社会主义思想' },
  ],
};

/** 章节名（未知 code 时回退为 code 本身，避免界面出现空白）。 */
export const CHAPTER_LABELS: Record<string, string> = Object.fromEntries(
  Object.values(CHAPTERS)
    .flat()
    .map((c) => [c.code, c.name]),
);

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

export const DISPUTE_TYPES = ['legacy_law', 'doctrine_conflict', 'typo'] as const;
export type DisputeType = (typeof DISPUTE_TYPES)[number];

export const DISPUTE_TYPE_LABELS: Record<DisputeType, string> = {
  legacy_law: '旧法过时',
  doctrine_conflict: '学说争议',
  typo: '题干/答案存疑',
};

export const DISPUTE_BADGE_LABELS: Record<DisputeType, string> = {
  legacy_law: '旧法待核',
  doctrine_conflict: '学说争议',
  typo: '题干/答案存疑',
};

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
  /** 考试日期（YYYY-MM-DD）。null = 没设置，今日页不显示倒计时。 */
  examDate: null,
  /** 每日刷题上限。0 = 不限。 */
  dailyQuestionLimit: 0,
} as const;

export const SETTINGS_KEY = {
  app: 'app',
  ui: 'ui',
  ai: 'ai',
} as const;
