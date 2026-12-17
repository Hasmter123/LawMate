import type { CaseEntry, Statute } from '@/schemas';

/** 兼容旧版法条引用识别的快捷法域常量。 */
export const LAW_FILTERS = ['全部', '民法典', '刑法', '刑事诉讼法', '民事诉讼法', '行政'] as const;

/** 主流法学学科顺序（对齐法考与法学本科核心学科体系）。 */
export const MAIN_LAW_SUBJECTS = [
  '民法',
  '刑法',
  '行政法',
  '民诉',
  '刑诉',
  '宪法与组织法',
  '商经法',
  '三国法',
] as const;

export type MainLawSubject = (typeof MAIN_LAW_SUBJECTS)[number];

const MAIN_LAW_SUBJECT_SET = new Set<string>(MAIN_LAW_SUBJECTS);

/** 去掉「中华人民共和国」前缀，生成紧凑的法典简称标签。 */
export function shortLawLabel(lawName: string): string {
  return lawName.replace(/^中华人民共和国/, '').trim() || lawName.trim();
}

/**
 * 将一部法律归类到主流法学学科；未命中任何已知学科的新导入单行法，降级返回其简称作为独立标签。
 */
export function classifyLawSubject(lawName: string): string {
  const name = shortLawLabel(lawName);
  if (!name) return '其他';

  // 先判诉讼法（避免「刑事诉讼法」误判为「刑法」、「民事诉讼法」误判为「民法」）
  if (/刑事诉讼|监狱法|社区矫正/.test(name)) return '刑诉';
  if (/民事诉讼|仲裁法|海事诉讼/.test(name)) return '民诉';

  // 先判宪法与组织法（避免「人民法院组织法」因含「民法」二字被误归入民法）
  if (/宪法|立法法|组织法|民族区域自治|选举法|代表法|国旗|国歌|国徽|香港|澳门/.test(name)) {
    return '宪法与组织法';
  }

  // 刑法
  if (/刑法/.test(name)) return '刑法';

  // 民法
  if (/民法典|民法总则|民法通则|物权|合同法|侵权责任|婚姻|继承|担保法/.test(name)) return '民法';

  // 行政法（含行政单行法、治安管理处罚法、公务员法、公职人员政务处分法、国家赔偿法等）
  if (
    /行政|治安管理处罚|公务员|公职人员政务处分|国家赔偿|监察法|警察法|土地管理|城乡规划|突发事件应对|政府信息/.test(
      name,
    )
  ) {
    return '行政法';
  }

  // 商经法（含海商法、公司法、破产法、保险法、票据法、证券法、劳动法、知产、税法、环保等）
  if (
    /海商|公司法|合伙企业|个人独资|破产法|票据法|保险法|证券法|信托法|商业银行|劳动|社会保险|反垄断|反不正当竞争|消费者权益|产品质量|电子商务|所得税|税收|环境保护|专利|商标|著作权|食品安全|审计法/.test(
      name,
    )
  ) {
    return '商经法';
  }

  // 三国法（国际公法/国际私法/国际经济法）
  if (/涉外民事关系|对外贸易|引渡|缔结条约|领海|专属经济区|国籍法|出境入境|外商投资/.test(name)) {
    return '三国法';
  }

  return name;
}

/** 判断某法条是否命中筛选标签（同时支持主流学科标签与具体单行法名称/旧版预设名）。 */
export function matchesLawFilter(lawName: string, filter: string): boolean {
  if (!filter || filter === '全部') return true;
  if (MAIN_LAW_SUBJECT_SET.has(filter)) {
    return classifyLawSubject(lawName) === filter;
  }
  return lawName.includes(filter);
}

/**
 * 动态生成主流学科筛选标签：
 * 1. 「全部」置顶；
 * 2. 按主流法学学科顺序输出库中实际有法条的学科（民法/刑法/行政法/民诉/刑诉/宪法与组织法/商经法/三国法）；
 * 3. 若有无法归入上述学科的新导入单行法，自动以其简称排在后面，确保不漏显。
 */
export function buildStatuteLawFilters(
  statutes: readonly Pick<Statute, 'lawName'>[],
): string[] {
  if (statutes.length === 0) return ['全部', ...MAIN_LAW_SUBJECTS.slice(0, 5)];

  const presentSubjects = new Set<string>();
  const extras: string[] = [];
  const extraSeen = new Set<string>();

  for (const s of statutes) {
    const subj = classifyLawSubject(s.lawName);
    if (MAIN_LAW_SUBJECT_SET.has(subj)) {
      presentSubjects.add(subj);
    } else if (subj && !extraSeen.has(subj)) {
      extraSeen.add(subj);
      extras.push(subj);
    }
  }

  const ordered = MAIN_LAW_SUBJECTS.filter((subj) => presentSubjects.has(subj));
  return ['全部', ...ordered, ...extras];
}

/**
 * 当选中某个包含多部单行法的学科（如「行政法」「宪法与组织法」）时，
 * 返回该学科下的具体单行法细分标签（少于 2 部法时返回空数组，不占空间）。
 */
export function buildSubLawFilters(
  statutes: readonly Pick<Statute, 'lawName'>[],
  subjectFilter: string,
): string[] {
  if (!subjectFilter || subjectFilter === '全部') return [];
  const names: string[] = [];
  const seen = new Set<string>();
  for (const s of statutes) {
    if (!matchesLawFilter(s.lawName, subjectFilter)) continue;
    const short = shortLawLabel(s.lawName);
    if (short && !seen.has(short)) {
      seen.add(short);
      names.push(short);
    }
  }
  return names.length >= 2 ? ['全部', ...names] : [];
}

/** 将一条案例归类到主流学科，无法归类时取第一条争点前缀。 */
export function classifyCaseSubject(c: Pick<CaseEntry, 'issues' | 'title'>): string {
  const text = `${c.issues.join(' ')} ${c.title}`;
  if (/刑事诉讼|刑诉/.test(text)) return '刑诉';
  if (/民事诉讼|民诉|管辖|再审/.test(text)) return '民诉';
  if (/刑法|刑事|犯罪|故意|过失|防卫|盗窃|抢劫|诈骗|故意杀人/.test(text)) return '刑法';
  if (/行政|治安|公务员|政务处分|复议|处罚/.test(text)) return '行政法';
  if (/宪法|立法法|组织法|民族区域自治/.test(text)) return '宪法与组织法';
  if (/海商|公司|破产|保险|票据|证券|劳动|反垄断|知产|著作权|专利|商标/.test(text)) return '商经法';
  if (/涉外|国际|海事|外贸/.test(text)) return '三国法';
  if (/民法|民事|合同|物权|侵权|婚姻|继承|人格权|善意取得/.test(text)) return '民法';
  const head = c.issues[0]?.split('/')[0]?.trim() ?? '';
  return head || '其他';
}

export function matchesCaseFilter(
  c: Pick<CaseEntry, 'issues' | 'title'>,
  filter: string,
): boolean {
  if (!filter || filter === '全部') return true;
  if (MAIN_LAW_SUBJECT_SET.has(filter)) {
    return classifyCaseSubject(c) === filter;
  }
  return c.issues.some((i) => i.includes(filter)) || c.title.includes(filter);
}

/** 动态生成案例主流学科筛选标签：主流学科排前，其余争点分类排后。 */
export function buildCaseFilters(
  cases: readonly Pick<CaseEntry, 'issues' | 'title'>[],
): string[] {
  if (cases.length === 0) return ['全部', ...MAIN_LAW_SUBJECTS.slice(0, 5)];

  const presentSubjects = new Set<string>();
  const extras: string[] = [];
  const extraSeen = new Set<string>();

  for (const c of cases) {
    const subj = classifyCaseSubject(c);
    if (MAIN_LAW_SUBJECT_SET.has(subj)) {
      presentSubjects.add(subj);
    } else if (subj && !extraSeen.has(subj)) {
      extraSeen.add(subj);
      extras.push(subj);
    }
  }

  const ordered = MAIN_LAW_SUBJECTS.filter((subj) => presentSubjects.has(subj));
  return ['全部', ...ordered, ...extras];
}

/** 从法条 id（如 st-civil-code-311 / st-criminal-law-017-1）提取条号数字部分，支持输入「311」或「第311条」直查。 */
function extractArticleNumber(id: string): string | null {
  const m = id.match(/-(\d{1,4})(?:-\d+)?$/);
  if (!m) return null;
  return String(Number(m[1]));
}

/**
 * 纯函数：按法典名称、条号（中文或阿拉伯数字）与正文关键词即时筛选本地法条。
 * 支持空格分隔的多关键词（如「民法典 311」「刑法 正当防卫」）。
 */
export function filterStatutes(
  statutes: readonly Statute[],
  options: { law?: string; query?: string } = {},
): Statute[] {
  const law = options.law ?? '全部';
  const rawQuery = (options.query ?? '').trim();
  const tokens = rawQuery
    ? rawQuery
        .split(/\s+/)
        .map((t) => t.trim())
        .filter(Boolean)
    : [];

  return statutes.filter((s) => {
    if (!matchesLawFilter(s.lawName, law)) return false;
    if (tokens.length === 0) return true;

    const lawLower = s.lawName.toLowerCase();
    const headingLower = s.heading.toLowerCase();
    const bodyLower = s.paragraphs.join(' ').toLowerCase();
    const issuesLower = s.issues.join(' ').toLowerCase();
    const articleNum = extractArticleNumber(s.id);

    return tokens.every((token) => {
      const lower = token.toLowerCase();
      if (
        lawLower.includes(lower) ||
        s.articleNo.includes(token) ||
        headingLower.includes(lower) ||
        bodyLower.includes(lower) ||
        issuesLower.includes(lower)
      ) {
        return true;
      }

      // 支持输入「311」或「第311条」匹配条号数字
      const numMatch = token.match(/^第?(\d{1,4})条?$/);
      if (numMatch && articleNum !== null) {
        return articleNum === String(Number(numMatch[1]));
      }
      return false;
    });
  });
}
