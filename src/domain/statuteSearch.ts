import type { CaseEntry, Statute } from '@/schemas';

/** 常用预设法域筛选（排序靠前）；实际渲染由 buildStatuteLawFilters / buildCaseFilters 动态追加已导入新法。 */
export const LAW_FILTERS = ['全部', '民法典', '刑法', '刑事诉讼法', '民事诉讼法', '行政'] as const;

/** 去掉「中华人民共和国」前缀，生成紧凑的法典简称标签。 */
export function shortLawLabel(lawName: string): string {
  return lawName.replace(/^中华人民共和国/, '').trim() || lawName.trim();
}

export function matchesLawFilter(lawName: string, filter: string): boolean {
  return !filter || filter === '全部' || lawName.includes(filter);
}

/**
 * 动态生成法条筛选标签：
 * 1. 「全部」置顶；
 * 2. 预设核心法域（民法典/刑法/刑事诉讼法/民事诉讼法/行政）按既定顺序排在前面（仅在库中存在对应法条时出现）；
 * 3. 其余已导入的所有不重复法律简称自动排在后面，导入新法后随 useLiveQuery 即时出现。
 */
export function buildStatuteLawFilters(
  statutes: readonly Pick<Statute, 'lawName'>[],
): string[] {
  if (statutes.length === 0) return [...LAW_FILTERS];

  const presets = LAW_FILTERS.slice(1);
  const result: string[] = ['全部'];
  const seen = new Set<string>(result);

  for (const preset of presets) {
    if (statutes.some((s) => matchesLawFilter(s.lawName, preset))) {
      result.push(preset);
      seen.add(preset);
    }
  }

  for (const s of statutes) {
    const label = shortLawLabel(s.lawName);
    if (!label || seen.has(label)) continue;
    // 已被「行政」预设归类的行政单行本不重复拆分，其余新法（治安管理处罚法/海商法/立法法等）全部独立出标签
    if (seen.has('行政') && label.startsWith('行政')) continue;
    seen.add(label);
    result.push(label);
  }

  return result;
}

/**
 * 动态生成案例筛选标签：预设法域排前，案例库中出现的其余不重复争点一级分类自动追加在后。
 */
export function buildCaseFilters(
  cases: readonly Pick<CaseEntry, 'issues' | 'title'>[],
): string[] {
  if (cases.length === 0) return [...LAW_FILTERS];

  const presets = LAW_FILTERS.slice(1);
  const result: string[] = ['全部'];
  const seen = new Set<string>(result);

  const matchesCase = (c: Pick<CaseEntry, 'issues' | 'title'>, tag: string) =>
    c.issues.some((i) => i.includes(tag)) || c.title.includes(tag);

  for (const preset of presets) {
    if (cases.some((c) => matchesCase(c, preset))) {
      result.push(preset);
      seen.add(preset);
    }
  }

  for (const c of cases) {
    for (const issue of c.issues) {
      const head = issue.split('/')[0]?.trim() ?? '';
      if (!head || seen.has(head)) continue;
      seen.add(head);
      result.push(head);
    }
  }

  return result;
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
