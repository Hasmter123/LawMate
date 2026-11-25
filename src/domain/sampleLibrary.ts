/**
 * 知识中心「法条 / 案例」两个 tab 的占位数据。
 *
 * 注意：这不是正式法条库，也不是案例库。真正的数据链路还没做：
 * - 法条必须绑 `lawVersionId` + 生效日（PRD 硬规则，见 schemas/source.ts），否则条文修订后
 *   旧题还在装权威；这里先留字段形状，等 lawVersion 表落地再灌数据。
 * - 案例要挂 `sources` 与知识点双向跳转，且案例题涉及主观 rubric，不在 MVP 范围内。
 *
 * 条文原文取自政府公开页（见每条 source），逐字复制，未做改写。
 */

export interface StatuteEntry {
  id: string;
  /** 法律名称 + 条号，列表左侧用等宽体显示。 */
  law: string;
  article: string;
  /** 条文小标题（学理惯用名，非原文所有版本都带）。 */
  heading: string;
  /** 按「款」拆开，便于逐款引用。 */
  paragraphs: string[];
  /** 该条能回答的争点，用于和知识点、题目对照。 */
  issues: string[];
  /** 现行版本说明。正式接入时应换成 lawVersionId。 */
  versionNote: string;
  source: string;
}

export interface CaseEntry {
  id: string;
  title: string;
  court: string;
  /** 案号；不起诉决定一类没有案号，留空。 */
  caseNo: string;
  year: number;
  holding: string;
  statutes: string[];
  /** 该案能回答的争点，与法条的 issues 同一套词表。 */
  issues: string[];
}

export const SAMPLE_STATUTES: readonly StatuteEntry[] = [
  {
    id: 'criminal-law-20',
    law: '刑法',
    article: '第二十条',
    heading: '正当防卫',
    paragraphs: [
      '为了使国家、公共利益、本人或者他人的人身、财产和其他权利免受正在进行的不法侵害，而采取的制止不法侵害的行为，对不法侵害人造成损害的，属于正当防卫，不负刑事责任。',
      '正当防卫明显超过必要限度造成重大损害的，应当负刑事责任，但是应当减轻或者免除处罚。',
      '对正在进行行凶、杀人、抢劫、强奸、绑架以及其他严重危及人身安全的暴力犯罪，采取防卫行为，造成不法侵害人伤亡的，不属于防卫过当，不负刑事责任。',
    ],
    issues: ['正当防卫的成立条件', '防卫过当的罪过形式', '特殊防卫的适用范围'],
    versionNote: '现行刑法（1997 年施行，2020 年修正）',
    source: 'https://www.shandan.gov.cn/zfxxgk/xzzfxgk/dlz_7366/xzswgk4/ggflfw_7377/fzxcjy_7379/202311/t20231114_1140288_ghb.html',
  },
  {
    id: 'criminal-law-21',
    law: '刑法',
    article: '第二十一条',
    heading: '紧急避险',
    paragraphs: [
      '为了使国家、公共利益、本人或者他人的人身、财产和其他权利免受正在发生的危险，不得已采取的紧急避险行为，造成损害的，不负刑事责任。',
      '紧急避险超过必要限度造成不应有的损害的，应当负刑事责任，但是应当减轻或者免除处罚。',
      '第一款中关于避免本人危险的规定，不适用于职务上、业务上负有特定责任的人。',
    ],
    issues: ['紧急避险与正当防卫的区别', '避险过当的认定', '职务上负有特定责任者的例外'],
    versionNote: '现行刑法（1997 年施行，2020 年修正）',
    source: 'https://www.shandan.gov.cn/zfxxgk/xzzfxgk/dlz_7366/xzswgk4/ggflfw_7377/fzxcjy_7379/202311/t20231114_1140288_ghb.html',
  },
];

export const SAMPLE_CASES: readonly CaseEntry[] = [
  {
    id: 'case-yuhuan',
    title: '于欢故意伤害案——防卫限度的认定',
    court: '山东省高级人民法院',
    caseNo: '(2017)鲁刑终151号',
    year: 2017,
    holding:
      '对正在进行的非法限制人身自由并伴有侮辱、轻微暴力的不法侵害，持刀捅刺致一人死亡、二人重伤，明显超过必要限度，构成防卫过当，应负刑事责任但减轻处罚。',
    statutes: ['刑法 第二十条第二款'],
    issues: ['正当防卫的成立条件', '防卫过当的罪过形式'],
  },
  {
    id: 'case-kunshan',
    title: '昆山反杀案——特殊防卫的适用',
    court: '昆山市公安局',
    caseNo: '',
    year: 2018,
    holding:
      '面对持刀行凶、严重危及人身安全的暴力犯罪，反击致侵害人死亡属特殊防卫，不负刑事责任。判断应立足防卫时的具体情境，不能苛求防卫人。',
    statutes: ['刑法 第二十条第三款'],
    issues: ['特殊防卫的适用范围'],
  },
];
