/**
 * 法律条文引用识别与中文条号解析（纯函数）。
 *
 * 用于在题目题干与解析中自动识别形如「《民法典》第172条」「《刑法》第二十条」的法条引用，
 * 让法学生点击即可直接打开考场法典抽屉并精准定位条文，免去手动记条号再搜索的摩擦。
 */
import { LAW_FILTERS } from '@/domain/statuteSearch';

export interface StatuteRefTarget {
  /** 命中的原始文本，如「《民法典》第172条」 */
  raw: string;
  /** 书名号内的法律名称，如「民法典」 */
  lawName: string;
  /** 映射到 LAW_FILTERS 的快捷法域，匹配不到则为「全部」 */
  filterLaw: string;
  /** 提取的阿拉伯数字条号（如「172」），用于直接传入 filterStatutes 查询 */
  articleNumber: string;
  /** 推荐预填到搜索框的关键词 */
  searchQuery: string;
}

export type LegalTextSegment =
  | { kind: 'text'; text: string }
  | { kind: 'statute'; text: string; target: StatuteRefTarget };

const CN_DIGITS: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

/** 将中文条号（如「二十」「一百七十二」「一千零五十二」）或阿拉伯数字统一转为数字字符串。 */
export function parseArticleNumber(rawNum: string): string {
  const trimmed = rawNum.trim();
  if (/^\d+$/.test(trimmed)) return String(Number(trimmed));

  let total = 0;
  let current = 0;
  for (const ch of trimmed) {
    if (ch in CN_DIGITS) {
      current = CN_DIGITS[ch]!;
    } else if (ch === '十') {
      total += (current || 1) * 10;
      current = 0;
    } else if (ch === '百') {
      total += (current || 1) * 100;
      current = 0;
    } else if (ch === '千') {
      total += (current || 1) * 1000;
      current = 0;
    } else {
      return trimmed;
    }
  }
  total += current;
  return total > 0 ? String(total) : trimmed;
}

function resolveLawFilter(lawName: string): string {
  const normalized = lawName.replace(/^中华人民共和国/, '').trim();
  for (const f of LAW_FILTERS) {
    if (f === '全部') continue;
    if (normalized.includes(f)) return f;
  }
  if (/行政/.test(normalized)) return '行政';
  return '全部';
}

const STATUTE_REF_RE =
  /《([^》]{2,26})》\s*第\s*([0-9一二三四五六七八九十百千零〇两]{1,8})\s*条(?:之[一二三四五六七八九十0-9]+)?/g;

/** 将一段题干或解析拆分为普通文本与可点击法条引用。 */
export function parseLegalTextSegments(text: string): LegalTextSegment[] {
  if (!text) return [];
  const segments: LegalTextSegment[] = [];
  let lastIndex = 0;
  STATUTE_REF_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = STATUTE_REF_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ kind: 'text', text: text.slice(lastIndex, match.index) });
    }
    const raw = match[0];
    const lawName = (match[1] ?? '').trim();
    const articleNumber = parseArticleNumber(match[2] ?? '');
    const filterLaw = resolveLawFilter(lawName);
    const shortLaw = lawName.replace(/^中华人民共和国/, '').trim();
    const searchQuery =
      filterLaw !== '全部' ? articleNumber : `${shortLaw} ${articleNumber}`.trim();

    segments.push({
      kind: 'statute',
      text: raw,
      target: {
        raw,
        lawName: shortLaw || lawName,
        filterLaw,
        articleNumber,
        searchQuery,
      },
    });
    lastIndex = STATUTE_REF_RE.lastIndex;
  }

  if (lastIndex < text.length) {
    segments.push({ kind: 'text', text: text.slice(lastIndex) });
  }
  return segments;
}
