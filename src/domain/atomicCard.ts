/**
 * 原子化 SM-2 记忆卡片提炼引擎（双轨解耦：原题重刷 vs 知识点闪卡）。
 *
 * 提供三种互补能力：
 * 1. `buildAtomicCardPrompt()`：内置法学教研专家 Prompt 模板（严格遵循最小信息原则）；
 * 2. `parseAtomicCardJson()`：严格解析并校验 AI 返回的 JSON（自动剥离 Markdown 围栏与长度限制）；
 * 3. `distillAtomicCardOffline()`：纯本地离线提炼器，无需网络或 API Key 也能把错题抽象为
 *    去案例化、去选项化的结构化原子卡（frontTitle + backRule + pitfallNote + tags）。
 */
import { detectCardNeedsRefactor } from '@/domain/cardRefactor';
import type { Card, Question } from '@/schemas';
import { SUBJECT_LABELS } from '@shared/constants';

export interface AtomicCardDraft {
  frontTitle: string;
  backRule: string;
  pitfallNote: string;
  tags: string[];
  /** 所引法条名称、条号及效力状态备注；无法确认时必须标注「待核实」，禁止编造条号。 */
  lawRef: string;
}

export const ATOMIC_CARD_SYSTEM_PROMPT = `你是一位精通中国法学教育与法律职业资格考试的教研专家。你的任务是将用户做错的一道法学题目，提炼转化为一张符合「最小信息原则（SM-2 间隔重复算法）」的高质量原子化记忆卡片。

【严格约束】
1. **严禁直接复制原题干**：禁止出现“甲某……乙某……”等具体案例人物故事，必须将具体案情抽象为通用的法律概念、构成要件或规则适用条件。
2. **严禁出现 A/B/C/D 选项**：记忆卡不是选择题，背面必须直接给出准确的法学结论与规范依据。
3. **控制篇幅以适配移动端屏幕**：正面不超过 50 个汉字，背面核心规则不超过 150 个汉字，踩坑提示不超过 60 个汉字。
4. **法条准确且严禁编造**：优先引用中国现行有效法条与主流学理通说；在 \`lawRef\` 中注明法条名称、条号及效力状态备注，若无法确认具体条号，必须标注“待核实”，严禁编造条号或把修订草案写成现行标准答案。

【输出格式要求】
请严格输出合法的 JSON 对象，不要包含任何 Markdown 代码块标记以外的多余解释：
{
  "frontTitle": "正面设问：用一句话精准提问核心考点或易混概念对比（≤50字，例如：'表见代理与狭义无权代理在法律后果上的核心区别是什么？'）",
  "backRule": "背面核心规范：分点列出构成要件、法律效果及现行法条依据（≤150字，关键术语用【】标出）",
  "pitfallNote": "本题踩坑点：一句话指出命题人在此题中设置的干扰项逻辑或易混淆边界（≤60字）",
  "tags": ["科目标签", "具体章节或考点标签"],
  "lawRef": "所引现行有效法条名称、条号及效力状态备注（无法确认具体条号时填'待核实'）"
}`;

/** 拼装完整提炼 Prompt，可供复制给外部大模型或交由用户自配的本地/兼容 API 调用。 */
export function buildAtomicCardPrompt(
  question: Pick<Question, 'stem' | 'options' | 'answerKeys' | 'analysis'>,
  userAnswer: readonly string[] = [],
): string {
  const optionsText =
    question.options.length > 0
      ? question.options.map((o) => `${o.key}. ${o.text}`).join('\n')
      : '（无选项，为主观题/法条背诵题）';
  const correctText =
    question.answerKeys.length > 0 ? question.answerKeys.join('、') : '（详见参考解析）';
  const userText = userAnswer.length > 0 ? userAnswer.join('、') : '（未作答或自评失分）';

  return `${ATOMIC_CARD_SYSTEM_PROMPT}

【待提炼的错题数据】
- 题目内容：${question.stem}
- 选项内容：
${optionsText}
- 正确答案：${correctText}
- 用户错选：${userText}
- 题目解析：${question.analysis || '（暂无解析）'}`;
}

function clampText(text: string, maxLen: number): string {
  const clean = text.replace(/\r\n/g, '\n').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 1)).trim()}…`;
}

/** 去除常见 Markdown 代码围栏，提取合法 JSON 字符串。 */
function stripCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenced && fenced[1]) return fenced[1].trim();
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) return trimmed.slice(start, end + 1);
  return trimmed;
}

/** 解析并校验 AI 输出的原子化卡片 JSON：自动剥离 Markdown 围栏，字段缺失或非法时抛出明确错误。 */
export function parseAtomicCardJson(rawText: string): AtomicCardDraft {
  const cleaned = stripCodeFence(rawText);
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch (e) {
    throw new Error(`JSON 解析失败（请重试或改用手工编辑）：${e instanceof Error ? e.message : String(e)}`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('返回内容不是合法 JSON 对象，请重试或手工编辑');
  }
  const obj = parsed as Record<string, unknown>;
  const rawFront = typeof obj.frontTitle === 'string' ? obj.frontTitle.trim() : '';
  const rawBack = typeof obj.backRule === 'string' ? obj.backRule.trim() : '';
  const rawPitfall = typeof obj.pitfallNote === 'string' ? obj.pitfallNote.trim() : '';
  const rawLawRef = typeof obj.lawRef === 'string' ? obj.lawRef.trim() : '';

  if (!rawFront) throw new Error('缺少 frontTitle（正面设问），已阻止写入残缺卡片');
  if (!rawBack) throw new Error('缺少 backRule（背面核心规范），已阻止写入残缺卡片');

  const frontTitle = clampText(rawFront, 50);
  const backRule = clampText(rawBack, 200);
  const pitfallNote = rawPitfall
    ? clampText(rawPitfall, 80)
    : '注意区分概念适用前提与例外情形，避免被干扰项偷换条件。';
  const lawRef = rawLawRef ? clampText(rawLawRef, 160) : '待核实';
  const tags = Array.isArray(obj.tags)
    ? obj.tags
        .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        .map((t) => t.trim().slice(0, 24))
        .slice(0, 6)
    : [];

  return {
    frontTitle,
    backRule,
    pitfallNote,
    tags,
    lawRef,
  };
}

/**
 * 按需触发控制：仅对高频错题（错误 ≥ 2 次）或用户勾选「不确定 ?」的薄弱题主动建议 AI 蒸馏，
 * 避免对整套题库无节制发起 API 请求。
 */
export function shouldRecommendAiDistill(input: {
  wrongCount: number;
  isUncertain?: boolean;
}): boolean {
  return input.wrongCount >= 2 || Boolean(input.isUncertain);
}

/** 清理选项编号与案例人物指代，提取法学考点短语。 */
function stripOptionMarkers(text: string): string {
  return text
    .replace(/(?:^|[\s，。；、])(?:选项)?[A-F](?:项|选项)?(?=[、：:.\s]|正确|错误|不当|符合|属于)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractStatuteRef(text: string): string | null {
  const m = text.match(/《[^》]{2,20}》(?:第[一二三四五六七八九十百千0-9]+条(?:之[一二三四五六七八九十])?)?/);
  return m ? m[0] : null;
}

function extractConceptHint(question: Pick<Question, 'stem' | 'analysis' | 'tags' | 'subjectId'>): string {
  const cleanTag = question.tags.find((t) => t.length >= 2 && t.length <= 16 && !/^lawbench$/i.test(t));
  if (cleanTag) return cleanTag;

  const statute = extractStatuteRef(`${question.stem} ${question.analysis}`);
  if (statute) return statute;

  // 尝试从题干设问中提取核心法律概念（避开“甲/乙/丙/丁”等具体案情故事）
  const questionPart = question.stem.split(/[。！？]/).filter(Boolean).pop() ?? question.stem;
  const quoted = questionPart.match(/“([^”]{2,16})”|「([^」]{2,16})」/);
  if (quoted) return quoted[1] ?? quoted[2] ?? '';

  const subjectName = SUBJECT_LABELS[question.subjectId] ?? '法学';
  return `${subjectName}核心规则`;
}

/**
 * 纯本地离线提炼器：不复制原题干故事、不出现 A/B/C/D 选项，
 * 将错题提炼为符合移动端篇幅的原子化知识卡片。
 */
export function distillAtomicCardOffline(
  question: Pick<Question, 'subjectId' | 'stem' | 'options' | 'answerKeys' | 'analysis' | 'tags'>,
  userAnswer: readonly string[] = [],
): AtomicCardDraft {
  const subjectName = SUBJECT_LABELS[question.subjectId] ?? '法学';
  const concept = extractConceptHint(question);

  // 1. 生成正面设问（≤50字，绝不照抄“甲某/乙某”案例故事）
  const hasCaseStory = /[甲乙丙丁戊某]/.test(question.stem) && question.stem.length > 45;
  let frontTitle: string;
  if (concept.startsWith('《')) {
    frontTitle = `${concept}的核心规范与适用条件是什么？`;
  } else if (!hasCaseStory && question.stem.length <= 44 && !/[A-D]/.test(question.stem)) {
    frontTitle = question.stem;
  } else {
    frontTitle = `【${subjectName}】${concept}的构成要件与法律效果是什么？`;
  }
  frontTitle = clampText(frontTitle, 50);

  // 2. 生成背面核心规范（≤150字，去选项字母，突出核心结论与法条）
  const correctTexts = question.options
    .filter((o) => question.answerKeys.includes(o.key))
    .map((o) => stripOptionMarkers(o.text))
    .filter(Boolean);

  const cleanedAnalysis = stripOptionMarkers(question.analysis);
  const statute = extractStatuteRef(`${question.analysis} ${question.stem}`);

  const ruleLines: string[] = [];
  if (statute) {
    ruleLines.push(`1. 规范依据：【${statute}】`);
  }
  if (correctTexts.length > 0) {
    ruleLines.push(`${ruleLines.length + 1}. 核心结论：${clampText(correctTexts.join('；'), 75)}`);
  }
  if (cleanedAnalysis) {
    const firstSentences = cleanedAnalysis
      .split(/[。；]/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 6 && !/^(?:本题|该题|答案|故选|综上所述)/.test(s))
      .slice(0, 2)
      .join('；');
    if (firstSentences) {
      ruleLines.push(`${ruleLines.length + 1}. 要件要点：${clampText(firstSentences, 70)}`);
    }
  }
  if (ruleLines.length === 0) {
    ruleLines.push(`1. 核心规则：结合【${concept}】的法定构成要件与例外情形准确适用。`);
  }
  const backRule = clampText(ruleLines.join('\n'), 150);

  // 3. 生成踩坑提示（≤60字，针对用户错选项或常见干扰逻辑）
  const wrongPick = userAnswer
    .filter((k) => !question.answerKeys.includes(k))
    .map((k) => question.options.find((o) => o.key === k))
    .find((o) => Boolean(o));

  let pitfallNote: string;
  if (wrongPick?.explain) {
    pitfallNote = clampText(`易混点：${stripOptionMarkers(wrongPick.explain)}`, 60);
  } else if (wrongPick?.text) {
    pitfallNote = clampText(`警惕干扰逻辑：勿将「${clampText(wrongPick.text, 24)}」与本规则混淆。`, 60);
  } else {
    pitfallNote = clampText(`命题常在【${concept}】的主体资格、期间或例外条件上设置陷阱。`, 60);
  }

  const tags = Array.from(
    new Set([subjectName, ...question.tags.slice(0, 2)].filter(Boolean)),
  ).slice(0, 4);

  const lawRef = statute ? `${statute}（现行有效，具体条号请核对）` : '待核实';

  return {
    frontTitle,
    backRule,
    pitfallNote,
    tags,
    lawRef,
  };
}

/**
 * 离线旧卡干跑提炼器：针对历史遗留的长题干/含 A/B/C/D 选项旧卡，
 * 若本地有关联原题则优先基于原题提炼；否则直接清洗剥离旧卡中的选项行与具体人物故事，
 * 生成符合最小信息原则的原子卡预览（不写库，供用户干跑审核）。
 */
export function distillLegacyCardOffline(
  card: Pick<Card, 'subjectId' | 'front' | 'back' | 'tags'>,
  linkedQuestion?: Pick<Question, 'subjectId' | 'stem' | 'options' | 'answerKeys' | 'analysis' | 'tags'> | null,
): AtomicCardDraft {
  if (linkedQuestion) {
    return distillAtomicCardOffline(linkedQuestion);
  }
  const subjectName = SUBJECT_LABELS[card.subjectId ?? ''] ?? '法学';
  const combined = `${card.front}\n${card.back}`;
  const statute = extractStatuteRef(combined);

  // 去掉 A./B./C./D. 选项行，提取正文句子
  const cleanedFrontLines = card.front
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !/^[A-F][.、．\s]/i.test(line));
  const cleanedBackLines = card.back
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !/^[A-F][.、．]\s*(?:错误|不当|排除)/i.test(line))
    .map((line) => line.replace(/^[A-F][.、．]\s*(?:正确[，,。：:\s]*)?/i, '').trim())
    .filter(Boolean);

  const frontQuestion = cleanedFrontLines.join(' ');
  const concept =
    statute ??
    (card.tags?.find((t) => t.length >= 2 && t.length <= 16) ??
      (frontQuestion.match(/“([^”]{2,14})”|「([^」]{2,14})」/)?.[1] ?? `${subjectName}核心考点`));

  const hasCaseStory = /[甲乙丙丁戊某]/.test(frontQuestion) && frontQuestion.length > 40;
  const frontTitle = clampText(
    statute
      ? `${statute}的核心构成要件与适用规则是什么？`
      : !hasCaseStory && frontQuestion.length > 6 && frontQuestion.length <= 44
        ? frontQuestion
        : `【${subjectName}】${concept}的认定要件与法律效果是什么？`,
    50,
  );

  const ruleParts: string[] = [];
  if (statute) ruleParts.push(`1. 规范依据：【${statute}】`);
  const summaryBody = stripOptionMarkers(cleanedBackLines.join('；'));
  if (summaryBody) {
    ruleParts.push(`${ruleParts.length + 1}. 核心结论：${clampText(summaryBody, 110)}`);
  }
  if (ruleParts.length === 0) {
    ruleParts.push(`1. 核心规则：结合【${concept}】的法定构成要件与例外情形准确适用。`);
  }

  return {
    frontTitle,
    backRule: clampText(ruleParts.join('\n'), 150),
    pitfallNote: clampText(`旧卡重构提示：重点区分【${concept}】的构成要件边界与易混干扰项。`, 60),
    tags: Array.from(new Set([subjectName, ...(card.tags ?? []).slice(0, 2)].filter(Boolean))).slice(0, 4),
    lawRef: statute ? `${statute}（待核实条号）` : '待核实',
  };
}

/** 统一读取一张卡片的展示结构（兼容旧卡片、新版原子化卡片与遮字挖空卡片）。 */
export function resolveCardView(card: Card): {
  cardType: 'standard' | 'cloze';
  title: string;
  rule: string;
  pitfall: string;
  contrastNote: string;
  lawRef: string;
  lawSource: string;
  effectiveStatus: '现行有效' | '待人工核对' | null;
  sourceQuestionId: string | null;
  /** 是否为历史遗留长题干/选项旧卡（用于双轨降级折叠渲染与「待重构」极淡标签）。 */
  needsRefactor: boolean;
  /** 是否保留了重构前的旧版原文备份（支持一键回退）。 */
  hasLegacySnapshot: boolean;
  tags: string[];
} {
  const cardType = card.cardType === 'cloze' ? 'cloze' : 'standard';
  const title = (card.frontTitle && card.frontTitle.trim()) || card.front;
  const rule = (card.backRule && card.backRule.trim()) || card.back;
  const pitfall = (card.pitfallNote && card.pitfallNote.trim()) || '';
  const contrastNote = (card.contrastNote && card.contrastNote.trim()) || '';
  const lawRef = (card.lawRef && card.lawRef.trim()) || '';
  const lawSource = (card.lawSource && card.lawSource.trim()) || '';
  const effectiveStatus = card.effectiveStatus ?? null;
  const sourceQuestionId =
    card.sourceQuestionId !== undefined
      ? card.sourceQuestionId
      : card.refType === 'question'
        ? card.refId
        : null;
  const needsRefactor =
    card.needsRefactor !== undefined ? card.needsRefactor : detectCardNeedsRefactor(card);
  const hasLegacySnapshot = Boolean(card.legacySnapshot);
  const tags = card.tags ?? [];
  return {
    cardType,
    title,
    rule,
    pitfall,
    contrastNote,
    lawRef,
    lawSource,
    effectiveStatus,
    sourceQuestionId,
    needsRefactor,
    hasLegacySnapshot,
    tags,
  };
}

/** 把 `【术语】` 拆分为普通文本与加粗高亮片段，便于在卡片背面安全渲染（无 dangerouslySetInnerHTML）。 */
export function splitRuleHighlights(text: string): Array<{ text: string; strong: boolean }> {
  if (!text) return [];
  const parts: Array<{ text: string; strong: boolean }> = [];
  const re = /【([^】]+)】/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ text: text.slice(lastIndex, match.index), strong: false });
    }
    parts.push({ text: match[1] ?? '', strong: true });
    lastIndex = re.lastIndex;
  }
  if (lastIndex < text.length) {
    parts.push({ text: text.slice(lastIndex), strong: false });
  }
  return parts;
}
