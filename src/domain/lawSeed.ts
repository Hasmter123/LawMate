/**
 * 内置法条种子（刑法·总则 12 条 + 2 个案例）。
 *
 * 出处：山丹县人民政府《中华人民共和国刑法（第一章-第四章）》公开页
 * https://www.shandan.gov.cn/zfxxgk/xzzfxgk/dlz_7366/xzswgk4/ggflfw_7377/fzxcjy_7379/202311/t20231114_1140288_ghb.html
 *
 * 转录规则（改数据前必读）：
 * 1. 逐字复制，不改写、不节略；每条的 `sourceUrl` 必须能打开。
 * 2. 只清两类网页噪字：「中国刑事辩护网提供」「#p#分页标题#e#」；半角分号还原为全角「；」。
 * 3. 条内按「款」拆行，一款一项，便于逐款引用。
 * 4. 条目一旦入库就不改：条文修订时新增 lawVersion，而不是改旧行。
 */

export interface LawVersionSeed {
  id: string;
  lawName: string;
  versionLabel: string;
  promulgatedAt: string | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  status: 'in_force' | 'amended' | 'repealed' | 'pending';
  note: string;
}

export interface StatuteSeed {
  id: string;
  lawVersionId: string;
  lawName: string;
  articleNo: string;
  heading: string;
  paragraphs: string[];
  issues: string[];
  sourceUrl: string;
}

export interface CaseSeed {
  id: string;
  title: string;
  court: string;
  caseNo: string;
  year: number;
  holding: string;
  statuteIds: string[];
  issues: string[];
  sourceUrl: string;
}

const SOURCE =
  'https://www.shandan.gov.cn/zfxxgk/xzzfxgk/dlz_7366/xzswgk4/ggflfw_7377/fzxcjy_7379/202311/t20231114_1140288_ghb.html';

const LAW = '中华人民共和国刑法';
const LV = 'lv-criminal-law-current';

export const LAW_VERSION_SEEDS: readonly LawVersionSeed[] = [
  {
    id: LV,
    lawName: LAW,
    versionLabel: '现行文本（截至刑法修正案（十一））',
    promulgatedAt: '1997-03-14',
    effectiveFrom: '1997-10-01',
    effectiveTo: null,
    status: 'in_force',
    note: '现行刑法自 1997-10-01 施行，此后经修正案多次修正；本文件收录的是现行文本。',
  },
];

export const STATUTE_SEEDS: readonly StatuteSeed[] = [
  {
    id: 'st-crim-003',
    lawVersionId: LV,
    lawName: LAW,
    articleNo: '第三条',
    heading: '罪刑法定',
    paragraphs: [
      '法律明文规定为犯罪行为的，依照法律定罪处刑；法律没有明文规定为犯罪行为的，不得定罪处刑。',
    ],
    issues: ['罪刑法定原则'],
    sourceUrl: SOURCE,
  },
  {
    id: 'st-crim-004',
    lawVersionId: LV,
    lawName: LAW,
    articleNo: '第四条',
    heading: '法律面前人人平等',
    paragraphs: ['对任何人犯罪，在适用法律上一律平等。不允许任何人有超越法律的特权。'],
    issues: ['刑法适用平等'],
    sourceUrl: SOURCE,
  },
  {
    id: 'st-crim-005',
    lawVersionId: LV,
    lawName: LAW,
    articleNo: '第五条',
    heading: '罪责刑相适应',
    paragraphs: ['刑罚的轻重，应当与犯罪分子所犯罪行和承担的刑事责任相适应。'],
    issues: ['罪责刑相适应'],
    sourceUrl: SOURCE,
  },
  {
    id: 'st-crim-013',
    lawVersionId: LV,
    lawName: LAW,
    articleNo: '第十三条',
    heading: '犯罪概念',
    paragraphs: [
      '一切危害国家主权、领土完整和安全，分裂国家、颠覆人民民主专政的政权和推翻社会主义制度，破坏社会秩序和经济秩序，侵犯国有财产或者劳动群众集体所有的财产，侵犯公民私人所有的财产，侵犯公民的人身权利、民主权利和其他权利，以及其他危害社会的行为，依照法律应当受刑罚处罚的，都是犯罪，但是情节显著轻微危害不大的，不认为是犯罪。',
    ],
    issues: ['犯罪概念与但书'],
    sourceUrl: SOURCE,
  },
  {
    id: 'st-crim-014',
    lawVersionId: LV,
    lawName: LAW,
    articleNo: '第十四条',
    heading: '故意犯罪',
    paragraphs: [
      '明知自己的行为会发生危害社会的结果，并且希望或者放任这种结果发生，因而构成犯罪的，是故意犯罪。',
      '故意犯罪，应当负刑事责任。',
    ],
    issues: ['故意与过失的区分'],
    sourceUrl: SOURCE,
  },
  {
    id: 'st-crim-015',
    lawVersionId: LV,
    lawName: LAW,
    articleNo: '第十五条',
    heading: '过失犯罪',
    paragraphs: [
      '应当预见自己的行为可能发生危害社会的结果，因为疏忽大意而没有预见，或者已经预见而轻信能够避免，以致发生这种结果的，是过失犯罪。',
      '过失犯罪，法律有规定的才负刑事责任。',
    ],
    issues: ['故意与过失的区分', '过失犯罪的处罚范围'],
    sourceUrl: SOURCE,
  },
  {
    id: 'st-crim-016',
    lawVersionId: LV,
    lawName: LAW,
    articleNo: '第十六条',
    heading: '不可抗力和意外事件',
    paragraphs: [
      '行为在客观上虽然造成了损害结果，但是不是出于故意或者过失，而是由于不能抗拒或者不能预见的原因所引起的，不是犯罪。',
    ],
    issues: ['意外事件与过失的界限'],
    sourceUrl: SOURCE,
  },
  {
    id: 'st-crim-017',
    lawVersionId: LV,
    lawName: LAW,
    articleNo: '第十七条',
    heading: '刑事责任年龄',
    paragraphs: [
      '已满十六周岁的人犯罪，应当负刑事责任。',
      '已满十四周岁不满十六周岁的人，犯故意杀人、故意伤害致人重伤或者死亡、强奸、抢劫、贩卖毒品、放火、爆炸、投毒罪的，应当负刑事责任。',
      '已满十四周岁不满十八周岁的人犯罪，应当从轻或者减轻处罚。',
      '因不满十六周岁不予刑事处罚的，责令他的家长或者监护人加以管教；在必要的时候，也可以由政府收容教养。',
    ],
    issues: ['刑事责任年龄'],
    sourceUrl: SOURCE,
  },
  {
    id: 'st-crim-018',
    lawVersionId: LV,
    lawName: LAW,
    articleNo: '第十八条',
    heading: '特殊人员的刑事责任能力',
    paragraphs: [
      '精神病人在不能辨认或者不能控制自己行为的时候造成危害结果，经法定程序鉴定确认的，不负刑事责任，但是应当责令他的家属或者监护人严加看管和医疗；在必要的时候，由政府强制医疗。',
      '间歇性的精神病人在精神正常的时候犯罪，应当负刑事责任。',
      '尚未完全丧失辨认或者控制自己行为能力的精神病人犯罪的，应当负刑事责任，但是可以从轻或者减轻处罚。',
      '醉酒的人犯罪，应当负刑事责任。',
    ],
    issues: ['刑事责任能力'],
    sourceUrl: SOURCE,
  },
  {
    id: 'st-crim-020',
    lawVersionId: LV,
    lawName: LAW,
    articleNo: '第二十条',
    heading: '正当防卫',
    paragraphs: [
      '为了使国家、公共利益、本人或者他人的人身、财产和其他权利免受正在进行的不法侵害，而采取的制止不法侵害的行为，对不法侵害人造成损害的，属于正当防卫，不负刑事责任。',
      '正当防卫明显超过必要限度造成重大损害的，应当负刑事责任，但是应当减轻或者免除处罚。',
      '对正在进行行凶、杀人、抢劫、强奸、绑架以及其他严重危及人身安全的暴力犯罪，采取防卫行为，造成不法侵害人伤亡的，不属于防卫过当，不负刑事责任。',
    ],
    issues: ['正当防卫的成立条件', '防卫过当的罪过形式', '特殊防卫的适用范围'],
    sourceUrl: SOURCE,
  },
  {
    id: 'st-crim-021',
    lawVersionId: LV,
    lawName: LAW,
    articleNo: '第二十一条',
    heading: '紧急避险',
    paragraphs: [
      '为了使国家、公共利益、本人或者他人的人身、财产和其他权利免受正在发生的危险，不得已采取的紧急避险行为，造成损害的，不负刑事责任。',
      '紧急避险超过必要限度造成不应有的损害的，应当负刑事责任，但是应当减轻或者免除处罚。',
      '第一款中关于避免本人危险的规定，不适用于职务上、业务上负有特定责任的人。',
    ],
    issues: ['紧急避险与正当防卫的区别', '避险过当的认定'],
    sourceUrl: SOURCE,
  },
  {
    id: 'st-crim-023',
    lawVersionId: LV,
    lawName: LAW,
    articleNo: '第二十三条',
    heading: '犯罪未遂',
    paragraphs: [
      '已经着手实行犯罪，由于犯罪分子意志以外的原因而未得逞的，是犯罪未遂。',
      '对于未遂犯，可以比照既遂犯从轻或者减轻处罚。',
    ],
    issues: ['犯罪未遂与中止的区分'],
    sourceUrl: SOURCE,
  },
];

export const CASE_SEEDS: readonly CaseSeed[] = [
  {
    id: 'case-yuhuan',
    title: '于欢故意伤害案——防卫限度的认定',
    court: '山东省高级人民法院',
    caseNo: '(2017)鲁刑终151号',
    year: 2017,
    holding:
      '对正在进行的非法限制人身自由并伴有侮辱、轻微暴力的不法侵害，持刀捅刺致一人死亡、二人重伤，明显超过必要限度，构成防卫过当，应负刑事责任但减轻处罚。',
    statuteIds: ['st-crim-020'],
    issues: ['正当防卫的成立条件', '防卫过当的罪过形式'],
    sourceUrl: '',
  },
  {
    id: 'case-kunshan',
    title: '昆山反杀案——特殊防卫的适用',
    court: '昆山市公安局',
    caseNo: '',
    year: 2018,
    holding:
      '面对持刀行凶、严重危及人身安全的暴力犯罪，反击致侵害人死亡属特殊防卫，不负刑事责任。判断应立足防卫时的具体情境，不能苛求防卫人。',
    statuteIds: ['st-crim-020'],
    issues: ['特殊防卫的适用范围'],
    sourceUrl: '',
  },
];
