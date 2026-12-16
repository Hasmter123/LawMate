/**
 * 法学题干智能结构化渲染引擎（纯函数）。
 *
 * 三项核心处理：
 * 1. 案情与设问剥离：自动识别末尾设问句（如「下列哪一说法…」「关于本案…」「请问：…」），
 *    独立成块高亮展示；
 * 2. 长案情自动分段：超过 140 字且无换行符的案情正文，在中文句号处按语义长度智能拆成 2~3 个自然段；
 * 3. 人物代号标记切分：识别题干中的「甲、乙、丙、丁」（含「甲某/甲公司」等常见法学指代），
 *    为不同人物返回独立色槽，便于一眼理清多层法律关系。
 */
export const LONG_NARRATIVE_SPLIT_THRESHOLD = 140;

export interface StructuredStem {
  /** 案情自然段列表（可能为空：短直问题干只有设问没有案情） */
  narrativeParagraphs: string[];
  /** 剥离出的末尾设问句；若无法清晰区分案情与设问则为 null */
  prompt: string | null;
}

/** 常见法考/法本末尾设问句起始模式（须出现在前序案情句号/分号/换行之后） */
const PROMPT_LEAD_RE =
  /(?:^|[。；！？\n]\s*)(请问[:：]?[^。！？\n]*[？?：:]?|(?:关于|对于|针对|对此|据此|根据[^，。]{1,18}，)?(?:本案|此案|该[^，。]{1,12}|上述[^，。]{1,12}|下列|以下)[^。！？\n]{2,60}(?:[？?：:]|正确的(?:有|是)?|错误的(?:有|是)?|不正确的(?:有|是)?|说法|选项|表述|情形|做法|观点|处理)[^。！？\n]*[？?：:。]?)$/;

/**
 * 将长案情（>140 字且无换行符）在句号处按语义长度智能拆成 2~3 个自然段，
 * 避免大段文字墙，且不产生极短尾巴段。
 */
export function splitLongNarrative(text: string): string[] {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  // 已有显式换行，尊重原段落
  if (normalized.includes('\n')) {
    return normalized
      .split(/\n+/)
      .map((p) => p.trim())
      .filter(Boolean);
  }

  if (normalized.length <= LONG_NARRATIVE_SPLIT_THRESHOLD) {
    return [normalized];
  }

  // 按中文句号/感叹号/问号切句（保留标点）
  const sentences = normalized
    .split(/(?<=[。！？])/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (sentences.length <= 1) return [normalized];

  // 目标段数：141~260 字拆 2 段，超过 260 字拆 3 段
  const targetGroups = normalized.length > 260 && sentences.length >= 3 ? 3 : 2;
  const targetLen = normalized.length / targetGroups;

  const paragraphs: string[] = [];
  let buf = '';

  for (let i = 0; i < sentences.length; i += 1) {
    const s = sentences[i]!;
    const remainingSentences = sentences.length - 1 - i;
    const remainingGroups = targetGroups - paragraphs.length;

    buf += s;

    // 已经达到当前段目标长度，且后面还有足够句子分给剩余段时断段
    if (
      remainingGroups > 1 &&
      remainingSentences >= remainingGroups - 1 &&
      buf.length >= targetLen * 0.78
    ) {
      paragraphs.push(buf.trim());
      buf = '';
    }
  }

  if (buf.trim()) {
    // 防止末尾出现过短的孤立尾巴（<25字且已有 ≥2 段）
    if (paragraphs.length >= 2 && buf.trim().length < 25) {
      paragraphs[paragraphs.length - 1] = `${paragraphs[paragraphs.length - 1]}${buf.trim()}`;
    } else {
      paragraphs.push(buf.trim());
    }
  }

  return paragraphs;
}

/** 剥离末尾设问并将前置案情做智能自然段拆分。 */
export function structureLegalStem(stem: string): StructuredStem {
  const trimmed = stem.replace(/\r\n/g, '\n').trim();
  if (!trimmed) return { narrativeParagraphs: [], prompt: null };

  // 1. 尝试匹配典型法学末尾设问句
  const match = trimmed.match(PROMPT_LEAD_RE);
  if (match && match[1]) {
    const candidatePrompt = match[1].trim();
    const promptStart = trimmed.lastIndexOf(candidatePrompt);
    const before = trimmed.slice(0, promptStart).trim();
    // 只有前面确实存在足够长的案情（>=18字）时才剥离，否则整句当普通短题干
    if (before.length >= 18 && candidatePrompt.length >= 6) {
      return {
        narrativeParagraphs: splitLongNarrative(before),
        prompt: candidatePrompt,
      };
    }
  }

  // 2. 兜底：末尾是一个完整独立问句（前有句号且问句 ≤65 字）
  const lastSentenceBreak = Math.max(trimmed.lastIndexOf('。'), trimmed.lastIndexOf('\n'));
  if (lastSentenceBreak >= 18 && lastSentenceBreak < trimmed.length - 5) {
    const tail = trimmed.slice(lastSentenceBreak + 1).trim();
    if (/[？?：:]$/.test(tail) && tail.length <= 65) {
      const before = trimmed.slice(0, lastSentenceBreak + 1).trim();
      return {
        narrativeParagraphs: splitLongNarrative(before),
        prompt: tail,
      };
    }
  }

  return {
    narrativeParagraphs: splitLongNarrative(trimmed),
    prompt: null,
  };
}

export type ActorKey = '甲' | '乙' | '丙' | '丁';

export type ActorSegment =
  | { kind: 'text'; text: string }
  | { kind: 'actor'; text: string; actor: ActorKey };

/**
 * 匹配案情中的「甲、乙、丙、丁」人物/主体代号（支持甲某、甲公司、甲厂、甲区、甲市等，
 * 同时避免匹配到「指甲」「装甲」「乙肝」「丙酮」「丁香」「园丁」等非人物代号词）。
 */
const ACTOR_RE =
  /(?<![指装铁铠马花保园补])([甲乙丙丁])(某|公司|企业|工厂|厂|店|村|乡|镇|区|县|市|省|局|厅|部|方|男|女|父|母|子|妻|夫)?(?![肝烯醇酮氨醛酸烷香宁卯])/g;

export function splitActorSegments(text: string): ActorSegment[] {
  if (!text) return [];
  const result: ActorSegment[] = [];
  let lastIndex = 0;
  ACTOR_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = ACTOR_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      result.push({ kind: 'text', text: text.slice(lastIndex, match.index) });
    }
    const actor = match[1] as ActorKey;
    result.push({ kind: 'actor', text: match[0], actor });
    lastIndex = ACTOR_RE.lastIndex;
  }

  if (lastIndex < text.length) {
    result.push({ kind: 'text', text: text.slice(lastIndex) });
  }
  return result;
}
