/**
 * 题目内容指纹（contentHash）。
 *
 * 用途：导入去重、冲突检测、以及记录"这条作答基于哪个版本的题目"。
 * 要求：同样的语义内容必须得到同样的哈希——因此先归一化再算：
 * - 题干：去首尾空白、连续空白压成一个空格
 * - 选项：按编号排序，文本同样归一化
 * - 答案：去重后按字典序
 * 注意：不用随机盐，也不用 crypto.subtle（异步且需要安全上下文），
 * 这里只需要稳定与低碰撞，不需要密码学强度。
 */
export interface HashableQuestion {
  type: string;
  stem: string;
  options: readonly { key: string; text: string }[];
  answerKeys: readonly string[];
}

function collapse(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export function normalizedContent(q: HashableQuestion): string {
  const options = [...q.options]
    .map((o) => `${o.key}\u0001${collapse(o.text)}`)
    .sort()
    .join('\u0002');
  const answers = [...new Set(q.answerKeys.map((k) => k.trim()))].sort().join('');
  return [q.type, collapse(q.stem), options, answers].join('\u0003');
}

/** FNV-1a 32 位，两个不同种子拼成 16 位十六进制，足够个人题库去重。 */
function fnv1a(input: string, seed: number): number {
  let hash = seed >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

export function contentHash(q: HashableQuestion): string {
  const text = normalizedContent(q);
  const a = fnv1a(text, 0x811c9dc5).toString(16).padStart(8, '0');
  const b = fnv1a(text, 0x01000193).toString(16).padStart(8, '0');
  return `${a}${b}`;
}

/** 缺 id 时用哈希派生，保证同一题重复导入落到同一个 id 上。 */
export function deriveQuestionId(q: HashableQuestion, subjectPrefix: string): string {
  return `q_${subjectPrefix}_${contentHash(q).slice(0, 10)}`;
}

const SUBJECT_PREFIX: Record<string, string> = {
  'criminal-law': 'xf',
  'civil-law': 'mf',
  'criminal-procedure': 'xsf',
  'constitutional-law': 'xfv',
  'administrative-law': 'xzf',
  jurisprudence: 'fl',
  'chinese-legal-history': 'fzs',
};

export function subjectPrefix(subjectId: string): string {
  return SUBJECT_PREFIX[subjectId] ?? 'gen';
}
