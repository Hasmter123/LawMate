import type { Statute } from '@/schemas';

/** 常用法域快捷筛选，法典页与考场法典速查抽屉共用。 */
export const LAW_FILTERS = ['全部', '民法典', '刑法', '刑事诉讼法', '民事诉讼法', '行政'] as const;

export function matchesLawFilter(lawName: string, filter: string): boolean {
  return !filter || filter === '全部' || lawName.includes(filter);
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
