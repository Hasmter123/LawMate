/**
 * 内置法条种子（刑法总则 12 条 + 刑法分则 12 条 + 民法典总则 10 条 + 2 个案例）。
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
const CIVIL = '中华人民共和国民法典';
const LV_CIVIL = 'lv-civil-code-2020';

/** 刑法分则（第二编 第四—六章）：山丹县政府公开页。 */
const XF_SRC =
  'https://www.shandan.gov.cn/zfxxgk/xzzfxgk/dlz_7366/xzswgk4/ggflfw_7377/fzxcjy_7379/202401/t20240115_1171810_wap.html';
/** 民法典第一编 总则：最高人民检察院公开页。 */
const MF_SRC = 'https://www.spp.gov.cn/spp/ssmfdyflvdtpgz/202005/t20200512_478406.shtml';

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
  {
    id: LV_CIVIL,
    lawName: CIVIL,
    versionLabel: '2020 年通过，2021 年施行',
    promulgatedAt: '2020-05-28',
    effectiveFrom: '2021-01-01',
    effectiveTo: null,
    status: 'in_force',
    note: '民法典自 2021-01-01 施行，尚未修订。',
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
  {
    id: 'st-crim-232',
    lawVersionId: LV,
    lawName: LAW,
    articleNo: '第二百三十二条',
    heading: "故意杀人罪",
    paragraphs: [
      "故意杀人的，处死刑、无期徒刑或者十年以上有期徒刑；情节较轻的，处三年以上十年以下有期徒刑。",
    ],
    issues: ["故意杀人罪的构成"],
    sourceUrl: XF_SRC,
  },
  {
    id: 'st-crim-233',
    lawVersionId: LV,
    lawName: LAW,
    articleNo: '第二百三十三条',
    heading: "过失致人死亡罪",
    paragraphs: [
      "过失致人死亡的，处三年以上七年以下有期徒刑；情节较轻的，处三年以下有期徒刑。本法另有规定的，依照规定。",
    ],
    issues: ["过失致人死亡与故意杀人的界限"],
    sourceUrl: XF_SRC,
  },
  {
    id: 'st-crim-234',
    lawVersionId: LV,
    lawName: LAW,
    articleNo: '第二百三十四条',
    heading: "故意伤害罪；组织出卖人体器官罪",
    paragraphs: [
      "故意伤害他人身体的，处三年以下有期徒刑、拘役或者管制。",
      "犯前款罪，致人重伤的，处三年以上十年以下有期徒刑；致人死亡或者以特别残忍手段致人重伤造成严重残疾的，处十年以上有期徒刑、无期徒刑或者死刑。本法另有规定的，依照规定。",
    ],
    issues: ["故意伤害罪的构成"],
    sourceUrl: XF_SRC,
  },
  {
    id: 'st-crim-238',
    lawVersionId: LV,
    lawName: LAW,
    articleNo: '第二百三十八条',
    heading: "非法拘禁罪",
    paragraphs: [
      "非法拘禁他人或者以其他方法非法剥夺他人人身自由的，处三年以下有期徒刑、拘役、管制或者剥夺政治权利。具有殴打、侮辱情节的，从重处罚。",
      "犯前款罪，致人重伤的，处三年以上十年以下有期徒刑；致人死亡的，处十年以上有期徒刑。使用暴力致人伤残、死亡的，依照本法第二百三十四条、第二百三十二条的规定定罪处罚。",
      "为索取债务非法扣押、拘禁他人的，依照前两款的规定处罚。",
      "国家机关工作人员利用职权犯前三款罪的，依照前三款的规定从重处罚。",
    ],
    issues: ["非法拘禁罪的构成"],
    sourceUrl: XF_SRC,
  },
  {
    id: 'st-crim-239',
    lawVersionId: LV,
    lawName: LAW,
    articleNo: '第二百三十九条',
    heading: "绑架罪",
    paragraphs: [
      "以勒索财物为目的绑架他人的，或者绑架他人作为人质的，处十年以上有期徒刑或者无期徒刑，并处罚金或者没收财产；情节较轻的，处五年以上十年以下有期徒刑，并处罚金。",
      "犯前款罪，杀害被绑架人的，或者故意伤害被绑架人，致人重伤、死亡的，处无期徒刑或者死刑，并处没收财产。",
      "以勒索财物为目的偷盗婴幼儿的，依照前两款的规定处罚。",
    ],
    issues: ["绑架罪的构成"],
    sourceUrl: XF_SRC,
  },
  {
    id: 'st-crim-246',
    lawVersionId: LV,
    lawName: LAW,
    articleNo: '第二百四十六条',
    heading: "侮辱罪、诽谤罪",
    paragraphs: [
      "以暴力或者其他方法公然侮辱他人或者捏造事实诽谤他人，情节严重的，处三年以下有期徒刑、拘役、管制或者剥夺政治权利。",
      "前款罪，告诉的才处理，但是严重危害社会秩序和国家利益的除外。",
      "通过信息网络实施第一款规定的行为，被害人向人民法院告诉，但提供证据确有困难的，人民法院可以要求公安机关提供协助。",
    ],
    issues: ["侮辱罪与诽谤罪的界限"],
    sourceUrl: XF_SRC,
  },
  {
    id: 'st-crim-263',
    lawVersionId: LV,
    lawName: LAW,
    articleNo: '第二百六十三条',
    heading: "抢劫罪",
    paragraphs: [
      "以暴力、胁迫或者其他方法抢劫公私财物的，处三年以上十年以下有期徒刑，并处罚金；有下列情形之一的，处十年以上有期徒刑、无期徒刑或者死刑，并处罚金或者没收财产：",
      "（一）入户抢劫的；",
      "（二）在公共交通工具上抢劫的；",
      "（三）抢劫银行或者其他金融机构的；",
      "（四）多次抢劫或者抢劫数额巨大的；",
      "（五）抢劫致人重伤、死亡的；",
      "（六）冒充军警人员抢劫的；",
      "（七）持枪抢劫的；",
      "（八）抢劫军用物资或者抢险、救灾、救济物资的。",
    ],
    issues: ["抢劫罪的构成"],
    sourceUrl: XF_SRC,
  },
  {
    id: 'st-crim-264',
    lawVersionId: LV,
    lawName: LAW,
    articleNo: '第二百六十四条',
    heading: "盗窃罪",
    paragraphs: [
      "盗窃公私财物，数额较大的，或者多次盗窃、入户盗窃、携带凶器盗窃、扒窃的，处三年以下有期徒刑、拘役或者管制，并处或者单处罚金；数额巨大或者有其他严重情节的，处三年以上十年以下有期徒刑，并处罚金；数额特别巨大或者有其他特别严重情节的，处十年以上有期徒刑或者无期徒刑，并处罚金或者没收财产。",
    ],
    issues: ["盗窃罪的构成"],
    sourceUrl: XF_SRC,
  },
  {
    id: 'st-crim-266',
    lawVersionId: LV,
    lawName: LAW,
    articleNo: '第二百六十六条',
    heading: "诈骗罪",
    paragraphs: [
      "诈骗公私财物，数额较大的，处三年以下有期徒刑、拘役或者管制，并处或者单处罚金；数额巨大或者有其他严重情节的，处三年以上十年以下有期徒刑，并处罚金；数额特别巨大或者有其他特别严重情节的，处十年以上有期徒刑或者无期徒刑，并处罚金或者没收财产。本法另有规定的，依照规定。",
    ],
    issues: ["诈骗罪的构成"],
    sourceUrl: XF_SRC,
  },
  {
    id: 'st-crim-270',
    lawVersionId: LV,
    lawName: LAW,
    articleNo: '第二百七十条',
    heading: "侵占罪",
    paragraphs: [
      "将代为保管的他人财物非法占为己有，数额较大，拒不退还的，处二年以下有期徒刑、拘役或者罚金；数额巨大或者有其他严重情节的，处二年以上五年以下有期徒刑，并处罚金。",
      "将他人的遗忘物或者埋藏物非法占为己有，数额较大，拒不交出的，依照前款的规定处罚。",
      "本条罪，告诉的才处理。",
    ],
    issues: ["侵占罪与盗窃罪的界限"],
    sourceUrl: XF_SRC,
  },
  {
    id: 'st-crim-271',
    lawVersionId: LV,
    lawName: LAW,
    articleNo: '第二百七十一条',
    heading: "职务侵占罪；贪污罪",
    paragraphs: [
      "公司、企业或者其他单位的工作人员，利用职务上的便利，将本单位财物非法占为己有，数额较大的，处三年以下有期徒刑或者拘役，并处罚金；数额巨大的，处三年以上十年以下有期徒刑，并处罚金；数额特别巨大的，处十年以上有期徒刑或者无期徒刑，并处罚金。",
      "国有公司、企业或者其他国有单位中从事公务的人员和国有公司、企业或者其他国有单位委派到非国有公司、企业以及其他单位从事公务的人员有前款行为的，依照本法第三百八十二条、第三百八十三条的规定定罪处罚。",
    ],
    issues: ["职务侵占罪的构成"],
    sourceUrl: XF_SRC,
  },
  {
    id: 'st-crim-274',
    lawVersionId: LV,
    lawName: LAW,
    articleNo: '第二百七十四条',
    heading: "敲诈勒索罪",
    paragraphs: [
      "敲诈勒索公私财物，数额较大或者多次敲诈勒索的，处三年以下有期徒刑、拘役或者管制，并处或者单处罚金；数额巨大或者有其他严重情节的，处三年以上十年以下有期徒刑，并处罚金；数额特别巨大或者有其他特别严重情节的，处十年以上有期徒刑，并处罚金。",
    ],
    issues: ["敲诈勒索罪的构成"],
    sourceUrl: XF_SRC,
  },
  {
    id: 'st-civ-013',
    lawVersionId: LV_CIVIL,
    lawName: CIVIL,
    articleNo: '第十三条',
    heading: "",
    paragraphs: [
      "自然人从出生时起到死亡时止，具有民事权利能力，依法享有民事权利，承担民事义务。",
    ],
    issues: ["民事权利能力的起止"],
    sourceUrl: MF_SRC,
  },
  {
    id: 'st-civ-016',
    lawVersionId: LV_CIVIL,
    lawName: CIVIL,
    articleNo: '第十六条',
    heading: "",
    paragraphs: [
      "涉及遗产继承、接受赠与等胎儿利益保护的，胎儿视为具有民事权利能力。但是，胎儿娩出时为死体的，其民事权利能力自始不存在。",
    ],
    issues: ["胎儿利益的保护"],
    sourceUrl: MF_SRC,
  },
  {
    id: 'st-civ-019',
    lawVersionId: LV_CIVIL,
    lawName: CIVIL,
    articleNo: '第十九条',
    heading: "",
    paragraphs: [
      "八周岁以上的未成年人为限制民事行为能力人，实施民事法律行为由其法定代理人代理或者经其法定代理人同意、追认；但是，可以独立实施纯获利益的民事法律行为或者与其年龄、智力相适应的民事法律行为。",
    ],
    issues: ["民事行为能力的划分"],
    sourceUrl: MF_SRC,
  },
  {
    id: 'st-civ-020',
    lawVersionId: LV_CIVIL,
    lawName: CIVIL,
    articleNo: '第二十条',
    heading: "",
    paragraphs: [
      "不满八周岁的未成年人为无民事行为能力人，由其法定代理人代理实施民事法律行为。",
    ],
    issues: ["民事行为能力的划分"],
    sourceUrl: MF_SRC,
  },
  {
    id: 'st-civ-143',
    lawVersionId: LV_CIVIL,
    lawName: CIVIL,
    articleNo: '第一百四十三条',
    heading: "",
    paragraphs: [
      "具备下列条件的民事法律行为有效：",
      "（一）行为人具有相应的民事行为能力；",
      "（二）意思表示真实；",
      "（三）不违反法律、行政法规的强制性规定，不违背公序良俗。",
    ],
    issues: ["民事法律行为的效力"],
    sourceUrl: MF_SRC,
  },
  {
    id: 'st-civ-147',
    lawVersionId: LV_CIVIL,
    lawName: CIVIL,
    articleNo: '第一百四十七条',
    heading: "",
    paragraphs: [
      "基于重大误解实施的民事法律行为，行为人有权请求人民法院或者仲裁机构予以撤销。",
    ],
    issues: ["可撤销的民事法律行为"],
    sourceUrl: MF_SRC,
  },
  {
    id: 'st-civ-148',
    lawVersionId: LV_CIVIL,
    lawName: CIVIL,
    articleNo: '第一百四十八条',
    heading: "",
    paragraphs: [
      "一方以欺诈手段，使对方在违背真实意思的情况下实施的民事法律行为，受欺诈方有权请求人民法院或者仲裁机构予以撤销。",
    ],
    issues: ["可撤销的民事法律行为"],
    sourceUrl: MF_SRC,
  },
  {
    id: 'st-civ-152',
    lawVersionId: LV_CIVIL,
    lawName: CIVIL,
    articleNo: '第一百五十二条',
    heading: "",
    paragraphs: [
      "有下列情形之一的，撤销权消灭：",
      "（一）当事人自知道或者应当知道撤销事由之日起一年内、重大误解的当事人自知道或者应当知道撤销事由之日起九十日内没有行使撤销权；",
      "（二）当事人受胁迫，自胁迫行为终止之日起一年内没有行使撤销权；",
      "（三）当事人知道撤销事由后明确表示或者以自己的行为表明放弃撤销权。",
      "当事人自民事法律行为发生之日起五年内没有行使撤销权的，撤销权消灭。",
    ],
    issues: ["可撤销的民事法律行为"],
    sourceUrl: MF_SRC,
  },
  {
    id: 'st-civ-184',
    lawVersionId: LV_CIVIL,
    lawName: CIVIL,
    articleNo: '第一百八十四条',
    heading: "",
    paragraphs: [
      "因自愿实施紧急救助行为造成受助人损害的，救助人不承担民事责任。",
    ],
    issues: ["紧急救助的责任豁免"],
    sourceUrl: MF_SRC,
  },
  {
    id: 'st-civ-188',
    lawVersionId: LV_CIVIL,
    lawName: CIVIL,
    articleNo: '第一百八十八条',
    heading: "",
    paragraphs: [
      "向人民法院请求保护民事权利的诉讼时效期间为三年。法律另有规定的，依照其规定。",
      "诉讼时效期间自权利人知道或者应当知道权利受到损害以及义务人之日起计算。法律另有规定的，依照其规定。但是，自权利受到损害之日起超过二十年的，人民法院不予保护，有特殊情况的，人民法院可以根据权利人的申请决定延长。",
    ],
    issues: ["诉讼时效期间"],
    sourceUrl: MF_SRC,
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
