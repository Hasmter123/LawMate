/**
 * 本地纯确定性题库安检规则引擎（零 AI 调用、零数据库 IO、数据驱动）。
 *
 * 覆盖 8 类通用检查：
 * 1. `TRUNCATED_OR_INCOMPLETE` — 通用标点/成对括号/题干与解析残尾检测（无任何个案硬编码）
 * 2. `DUPLICATE_CONTENT` — 精确 `contentHash` 去重 + 按 `subjectId` 分桶的字符 2-shingle 初筛 + Jaccard 近似查重
 * 3. `STALE_LAW_VERSION` — 合并 `scanLegacyLaws()` + `lawVersions` 非现行版本 + 标准卡失效引文动态检测
 * 4. `STANDARD_CONFLICT` — 仅基于标准卡显式声明的 `deprecatedTerms` / `forbiddenPhrases` 与 `canonicalAnswers` 硬比对（禁用易误报的否定词启发式）
 * 5. `KNOWN_CONTROVERSY` — 命中含 `alternativeViews` 的标准卡但题目未标争议或主观题未挂争议采分点
 * 6. `MISSING_SOURCE_OR_YEAR` — 来源缺失，或真题来源缺少 4 位年份
 * 7. `AI_ORIGIN_ISOLATION` — AI 生成来源且未人工复核的隔离标记
 * 8. `UNMATCHED_STANDARD` — 本科目已存在知识标准卡但题目未关联且未命中任何触发词
 */
import { scanLegacyLaws } from '@/domain/legacyLaw';
import { contentHash } from '@/domain/questionHash';
import { isAiSimulated } from '@/domain/questionOrigin';
import {
  makeAuditQueueId,
  RUBRIC_SCORED_TYPES,
  type AuditQueueItem,
  type AuditRuleCode,
  type AuditSeverity,
  type KnowledgeStandard,
  type LawVersion,
  type Question,
  type Source,
} from '@/schemas';

export type AuditQuestionCandidate = Pick<
  Question,
  | 'id'
  | 'subjectId'
  | 'type'
  | 'stem'
  | 'options'
  | 'answerKeys'
  | 'analysis'
  | 'rubric'
  | 'sourceIds'
  | 'tags'
  | 'disputed'
  | 'reviewStatus'
  | 'standardIds'
  | 'contentHash'
> & {
  /** 在导入文件中的 0-based 序号（可选）。 */
  index?: number;
};

export interface AuditExistingQuestionRef {
  id: string;
  subjectId: Question['subjectId'];
  stem: string;
  contentHash: string;
}

export interface AuditContext {
  standards: readonly KnowledgeStandard[];
  lawVersions: readonly Pick<LawVersion, 'id' | 'lawName' | 'status' | 'versionLabel'>[];
  sourcesById: ReadonlyMap<string, Pick<Source, 'id' | 'kind' | 'title' | 'edition' | 'note'>>;
  /** 库中已有题目精确哈希集合。 */
  existingHashes?: ReadonlySet<string>;
  /** 库中已有题目摘要，用于跨批次近似查重。 */
  existingQuestions?: readonly AuditExistingQuestionRef[];
  /** 题库包 meta.generator（如含 AI 工具名则纳入规则 #7 判定）。 */
  generator?: string;
  /** 近似查重 Jaccard 阈值（默认 0.85）。 */
  nearDuplicateThreshold?: number;
}

export interface AuditFinding {
  /** 确定性主键：`${questionId}::${ruleCode}` */
  id: string;
  questionId: string;
  questionIndex: number;
  questionContentHash: string;
  ruleCode: AuditRuleCode;
  severity: AuditSeverity;
  summary: string;
  evidence: string;
  matchedStandardIds: string[];
}

export interface AuditSummary {
  totalQuestions: number;
  flaggedQuestions: number;
  totalFindings: number;
  bySeverity: Record<AuditSeverity, number>;
  byRule: Partial<Record<AuditRuleCode, number>>;
}

export interface AuditReport {
  findings: AuditFinding[];
  findingsByQuestionId: Record<string, AuditFinding[]>;
  summary: AuditSummary;
}

const PAIRED_BRACKETS: ReadonlyArray<readonly [string, string]> = [
  ['“', '”'],
  ['「', '」'],
  ['（', '）'],
  ['(', ')'],
  ['《', '》'],
  ['【', '】'],
];

/** 常见句末合法终结符（含填空括号与下划线）。 */
const VALID_TERMINAL_RE = /[。？！?!）)」”》】\]…—_：:]$/;
/** 明确表示句中截断的悬空尾字或连接标点。 */
const DANGLING_STEM_END_RE = /[，、；,;]$|(?:的|与|和|或|及|在|对|向|被|将|把|若|因|于|并且|以及|或者|应当|属于|构成)$/;
const DANGLING_ANALYSIS_END_RE = /[，、；：,;]$|(?:的|因|故|但|而|并|且|即|因为|因此|所以|但是)$/;
const FILL_BLANK_END_RE = /(?:\(\s*\)|（\s*）|_{2,})$/;
const YEAR_RE = /(?:199\d|20[0-3]\d)/;
const AI_GENERATOR_RE = /\b(?:ai|gpt|chatgpt|claude|gemini|deepseek|llm|qwen|kimi|doubao|copilot)\b|大模型|人工智能/i;

/** 归一化文本：去空白与常见标点，便于精确比对与字符 2-shingle。 */
export function normalizeLegalText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\s\u3000`~!@#$%^&*()_+\-=[\]{};':"\\|,.<>/?，。？！；：“”‘’（）【】《》、·—…]/g, '');
}

/** 构造字符 bigram（2-shingle）集合。 */
function buildCharBigrams(normalized: string): Set<string> {
  const out = new Set<string>();
  if (normalized.length < 2) {
    if (normalized.length === 1) out.add(normalized);
    return out;
  }
  for (let i = 0; i < normalized.length - 1; i += 1) {
    out.add(normalized.slice(i, i + 2));
  }
  return out;
}

function jaccardSimilarity(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  if (a.size === 0 || b.size === 0) return 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let intersection = 0;
  for (const token of small) {
    if (large.has(token)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function findUnclosedBrackets(text: string): string[] {
  const broken: string[] = [];
  for (const [open, close] of PAIRED_BRACKETS) {
    let openCount = 0;
    let closeCount = 0;
    for (const ch of text) {
      if (ch === open) openCount += 1;
      else if (ch === close) closeCount += 1;
    }
    if (openCount !== closeCount) {
      broken.push(`${open}${close}(${openCount}/${closeCount})`);
    }
  }
  return broken;
}

/** 规则 #1：通用完整性与句末残缺检测（区分题干与解析，无个案硬编码）。 */
function checkTruncatedOrIncomplete(q: AuditQuestionCandidate): string | null {
  const issues: string[] = [];
  const stem = q.stem.trim();
  const normalizedStem = normalizeLegalText(stem);

  if (normalizedStem.length < 6) {
    issues.push('题干过短（有效字符不足 6 字）');
  } else {
    const stemBrackets = findUnclosedBrackets(stem);
    if (stemBrackets.length > 0) {
      issues.push(`题干成对符号未闭合：${stemBrackets.join('、')}`);
    }
    if (!FILL_BLANK_END_RE.test(stem)) {
      if (DANGLING_STEM_END_RE.test(stem)) {
        issues.push(`题干句末疑似截断（结尾为「${stem.slice(-8)}」）`);
      } else if (stem.length >= 20 && !VALID_TERMINAL_RE.test(stem)) {
        issues.push(`长题干缺少句末终结标点（结尾为「${stem.slice(-8)}」）`);
      }
    }
  }

  // 客观题选项空文本检测
  if (!(RUBRIC_SCORED_TYPES as readonly string[]).includes(q.type)) {
    const emptyOpt = q.options.find((o) => o.text.trim().length === 0);
    if (emptyOpt) {
      issues.push(`选项 ${emptyOpt.key} 文本为空`);
    }
  }

  // 解析区残缺检测（仅在解析非空且具备句子长度时检查）
  const analysis = q.analysis.trim();
  if (analysis.length >= 10) {
    const analysisBrackets = findUnclosedBrackets(analysis);
    if (analysisBrackets.length > 0) {
      issues.push(`解析成对符号未闭合：${analysisBrackets.join('、')}`);
    }
    if (DANGLING_ANALYSIS_END_RE.test(analysis)) {
      issues.push(`解析句末疑似截断（结尾为「${analysis.slice(-8)}」）`);
    }
  }

  return issues.length > 0 ? issues.join('；') : null;
}

interface ShingleEntry {
  id: string;
  normalized: string;
  bigrams: Set<string>;
}

/**
 * 按 `subjectId` 分桶 + 字符 2-shingle 倒排索引初筛，避免大题库 O(N²) 近似查重卡顿。
 */
class SubjectNearDuplicateIndex {
  private readonly buckets = new Map<
    string,
    {
      entries: ShingleEntry[];
      inverted: Map<string, number[]>;
    }
  >();

  private getBucket(subjectId: string) {
    let bucket = this.buckets.get(subjectId);
    if (!bucket) {
      bucket = { entries: [], inverted: new Map() };
      this.buckets.set(subjectId, bucket);
    }
    return bucket;
  }

  add(subjectId: string, id: string, stem: string): void {
    const normalized = normalizeLegalText(stem);
    if (normalized.length < 12) return;
    const bigrams = buildCharBigrams(normalized);
    if (bigrams.size < 4) return;

    const bucket = this.getBucket(subjectId);
    const entryIdx = bucket.entries.length;
    bucket.entries.push({ id, normalized, bigrams });

    for (const bg of bigrams) {
      const list = bucket.inverted.get(bg);
      if (list) list.push(entryIdx);
      else bucket.inverted.set(bg, [entryIdx]);
    }
  }

  findBestMatch(
    subjectId: string,
    stem: string,
    threshold: number,
  ): { id: string; similarity: number } | null {
    const normalized = normalizeLegalText(stem);
    if (normalized.length < 12) return null;
    const bigrams = buildCharBigrams(normalized);
    if (bigrams.size < 4) return null;

    const bucket = this.buckets.get(subjectId);
    if (!bucket || bucket.entries.length === 0) return null;

    // 通过倒排索引累计共享 bigram 次数，仅对初筛命中候选计算精确 Jaccard
    const overlapCounts = new Map<number, number>();
    for (const bg of bigrams) {
      const posting = bucket.inverted.get(bg);
      if (!posting) continue;
      for (const idx of posting) {
        overlapCounts.set(idx, (overlapCounts.get(idx) ?? 0) + 1);
      }
    }

    // 理论上 Jaccard >= t 必然满足 |A ∩ B| >= t * |A| / (2 - t)（保守下界 t * 0.5 * |A|）
    const minOverlap = Math.max(3, Math.floor(bigrams.size * threshold * 0.5));
    let best: { id: string; similarity: number } | null = null;

    for (const [idx, overlap] of overlapCounts) {
      if (overlap < minOverlap) continue;
      const candidate = bucket.entries[idx];
      if (!candidate) continue;
      const lenRatio =
        Math.min(normalized.length, candidate.normalized.length) /
        Math.max(normalized.length, candidate.normalized.length);
      if (lenRatio < 0.72) continue;

      const sim = jaccardSimilarity(bigrams, candidate.bigrams);
      if (sim >= threshold && (!best || sim > best.similarity)) {
        best = { id: candidate.id, similarity: sim };
      }
    }

    return best;
  }
}

/** 匹配本科目下的相关知识标准（优先显式 standardIds，其次 conflictTriggers 命中）。 */
function matchStandardsForQuestion(
  q: AuditQuestionCandidate,
  standardsById: ReadonlyMap<string, KnowledgeStandard>,
  standardsBySubject: ReadonlyMap<string, readonly KnowledgeStandard[]>,
): KnowledgeStandard[] {
  const matched = new Map<string, KnowledgeStandard>();

  for (const sid of q.standardIds ?? []) {
    const std = standardsById.get(sid);
    if (std && std.status === 'active') {
      matched.set(std.id, std);
    }
  }

  const subjectStandards = standardsBySubject.get(q.subjectId) ?? [];
  if (subjectStandards.length > 0) {
    const haystack = `${q.stem}\n${q.options.map((o) => o.text).join('\n')}\n${q.analysis}\n${q.tags.join(' ')}`;
    for (const std of subjectStandards) {
      if (std.status !== 'active' || matched.has(std.id)) continue;
      if (std.conflictTriggers.some((trigger) => trigger.length >= 2 && haystack.includes(trigger))) {
        matched.set(std.id, std);
      }
    }
  }

  return [...matched.values()];
}

function sameAnswerKeys(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const sa = [...a].sort();
  const sb = [...b].sort();
  return sa.every((v, idx) => v === sb[idx]);
}

/**
 * 对一批待导入/待检题目执行 8 类纯确定性安检。
 */
export function auditQuestions(
  questions: readonly AuditQuestionCandidate[],
  ctx: AuditContext,
): AuditReport {
  const threshold = ctx.nearDuplicateThreshold ?? 0.85;
  const standardsById = new Map<string, KnowledgeStandard>();
  const standardsBySubject = new Map<string, KnowledgeStandard[]>();

  for (const std of ctx.standards) {
    standardsById.set(std.id, std);
    if (std.status === 'active') {
      const list = standardsBySubject.get(std.subjectId);
      if (list) list.push(std);
      else standardsBySubject.set(std.subjectId, [std]);
    }
  }

  // 非现行法律版本名称（用于规则 #3 动态扩展）
  const staleLawNames = new Set<string>();
  for (const lv of ctx.lawVersions) {
    if (lv.status === 'repealed' || lv.status === 'amended') {
      staleLawNames.add(lv.lawName);
    }
  }
  for (const std of ctx.standards) {
    for (const cite of std.lawCitations) {
      if (cite.effectiveStatus === 'repealed' || cite.effectiveStatus === 'amended') {
        staleLawNames.add(cite.lawName);
      }
    }
  }

  // 规则 #2 查重索引（先装载存量题，再边扫边入桶）
  const seenHashes = new Set<string>(ctx.existingHashes ?? []);
  const nearDupIndex = new SubjectNearDuplicateIndex();
  for (const existing of ctx.existingQuestions ?? []) {
    nearDupIndex.add(existing.subjectId, existing.id, existing.stem);
  }

  const findings: AuditFinding[] = [];
  const findingsByQuestionId: Record<string, AuditFinding[]> = {};
  const bySeverity: Record<AuditSeverity, number> = { error: 0, warn: 0, info: 0 };
  const byRule: Partial<Record<AuditRuleCode, number>> = {};

  function pushFinding(
    q: AuditQuestionCandidate,
    qIndex: number,
    qHash: string,
    ruleCode: AuditRuleCode,
    severity: AuditSeverity,
    summary: string,
    evidence: string,
    matchedStandardIds: string[] = [],
  ): void {
    const item: AuditFinding = {
      id: makeAuditQueueId(q.id, ruleCode),
      questionId: q.id,
      questionIndex: qIndex,
      questionContentHash: qHash,
      ruleCode,
      severity,
      summary,
      evidence: evidence.slice(0, 600),
      matchedStandardIds,
    };
    findings.push(item);
    const bucket = findingsByQuestionId[q.id];
    if (bucket) bucket.push(item);
    else findingsByQuestionId[q.id] = [item];
    bySeverity[severity] += 1;
    byRule[ruleCode] = (byRule[ruleCode] ?? 0) + 1;
  }

  const generatorLooksAi = Boolean(ctx.generator && AI_GENERATOR_RE.test(ctx.generator));

  questions.forEach((q, idx) => {
    const qIndex = q.index ?? idx;
    const qHash = q.contentHash || contentHash(q);
    const matchedStandards = matchStandardsForQuestion(q, standardsById, standardsBySubject);
    const matchedStdIds = matchedStandards.map((s) => s.id);
    const combinedText = `${q.stem}\n${q.options.map((o) => o.text).join('\n')}\n${q.analysis}`;

    // 规则 #1：完整性 / 句末残缺检测
    const truncEvidence = checkTruncatedOrIncomplete(q);
    if (truncEvidence) {
      pushFinding(
        q,
        qIndex,
        qHash,
        'TRUNCATED_OR_INCOMPLETE',
        'error',
        '题干、选项或解析存在残缺/截断风险',
        truncEvidence,
        matchedStdIds,
      );
    }

    // 规则 #2：去重检测（精确 contentHash + 分桶 2-shingle Jaccard 近似查重）
    if (seenHashes.has(qHash)) {
      pushFinding(
        q,
        qIndex,
        qHash,
        'DUPLICATE_CONTENT',
        'warn',
        '检测到完全重复的题目（内容哈希相同）',
        `contentHash=${qHash}`,
        matchedStdIds,
      );
    } else {
      const near = nearDupIndex.findBestMatch(q.subjectId, q.stem, threshold);
      if (near) {
        pushFinding(
          q,
          qIndex,
          qHash,
          'DUPLICATE_CONTENT',
          'warn',
          `与既有题目 ${near.id} 高度相似（相似度 ${(near.similarity * 100).toFixed(0)}%）`,
          `疑似重复题 ID=${near.id}，字符 bigram Jaccard=${near.similarity.toFixed(3)}`,
          matchedStdIds,
        );
      }
      seenHashes.add(qHash);
      nearDupIndex.add(q.subjectId, q.id, q.stem);
    }

    // 规则 #3：法条效期告警（scanLegacyLaws + 动态非现行 lawVersions / 标准卡失效引文）
    const legacyHits = new Set<string>(scanLegacyLaws(q.stem, q.analysis));
    for (const staleLaw of staleLawNames) {
      if (combinedText.includes(staleLaw)) {
        legacyHits.add(staleLaw);
      }
    }
    for (const std of matchedStandards) {
      if (std.effectiveStatus === 'amended') {
        legacyHits.add(`标准「${std.title}」关联法条已修订`);
      }
    }
    if (legacyHits.size > 0) {
      pushFinding(
        q,
        qIndex,
        qHash,
        'STALE_LAW_VERSION',
        'warn',
        '题目可能涉及已废止或已修订旧法，请核对现行法规定',
        `命中项：${[...legacyHits].join('、')}`,
        matchedStdIds,
      );
    }

    // 规则 #4：标准答案与禁用旧表述硬比对（不使用易误报的否定词启发式）
    if (matchedStandards.length > 0) {
      const conflictReasons: string[] = [];
      const correctOptionText = q.options
        .filter((o) => q.answerKeys.includes(o.key))
        .map((o) => o.text)
        .join('\n');
      const inspectText = `${q.stem}\n${correctOptionText}\n${q.analysis}`.toLowerCase();
      const qNormStem = normalizeLegalText(q.stem);

      for (const std of matchedStandards) {
        for (const term of std.deprecatedTerms) {
          if (inspectText.includes(term.toLowerCase())) {
            conflictReasons.push(`命中标准[${std.id}]已废止术语「${term}」`);
          }
        }
        for (const phrase of std.forbiddenPhrases) {
          if (inspectText.includes(phrase.toLowerCase())) {
            conflictReasons.push(`命中标准[${std.id}]禁用错误表述「${phrase}」`);
          }
        }
        for (const canon of std.canonicalAnswers) {
          const hitByHash = Boolean(canon.stemHash && canon.stemHash === qHash);
          const hitByStem = Boolean(
            canon.normalizedStem && normalizeLegalText(canon.normalizedStem) === qNormStem,
          );
          if ((hitByHash || hitByStem) && !sameAnswerKeys(q.answerKeys, canon.answerKeys)) {
            conflictReasons.push(
              `与标准[${std.id}]核定答案冲突（题库=${q.answerKeys.join('')} vs 标准=${canon.answerKeys.join('')}${canon.note ? `：${canon.note}` : ''}）`,
            );
          }
        }
      }

      if (conflictReasons.length > 0) {
        pushFinding(
          q,
          qIndex,
          qHash,
          'STANDARD_CONFLICT',
          'warn',
          '题目表述或答案与本地知识标准存在明确冲突',
          conflictReasons.join('；'),
          matchedStdIds,
        );
      }
    }

    // 规则 #5：已知争议标签识别
    const controversialStds = matchedStandards.filter((s) => s.alternativeViews.length > 0);
    if (controversialStds.length > 0) {
      const isRubricType = (RUBRIC_SCORED_TYPES as readonly string[]).includes(q.type);
      const hasRubricDispute = Boolean(q.rubric?.points.some((p) => p.disputed !== null));
      const missingFlag = isRubricType ? !q.disputed && !hasRubricDispute : !q.disputed;
      if (missingFlag) {
        pushFinding(
          q,
          qIndex,
          qHash,
          'KNOWN_CONTROVERSY',
          'info',
          '命中已知学说争议考点，但题目尚未标注争议口径',
          `关联争议标准：${controversialStds.map((s) => `${s.id}(${s.title})`).join('、')}`,
          controversialStds.map((s) => s.id),
        );
      }
    }

    // 规则 #6：来源与年份缺失
    const linkedSources = q.sourceIds
      .map((sid) => ctx.sourcesById.get(sid))
      .filter((s): s is NonNullable<typeof s> => s !== undefined);
    if (q.sourceIds.length === 0) {
      pushFinding(
        q,
        qIndex,
        qHash,
        'MISSING_SOURCE_OR_YEAR',
        'warn',
        '题目缺少来源声明，将按规范降为 draft',
        'sourceIds 为空',
        matchedStdIds,
      );
    } else {
      const examSources = linkedSources.filter((s) => s.kind === 'exam_system');
      if (examSources.length > 0) {
        const yearContext = [
          ...examSources.map((s) => `${s.title} ${s.edition} ${s.note}`),
          ...q.tags,
          q.stem.slice(0, 40),
        ].join(' ');
        if (!YEAR_RE.test(yearContext)) {
          pushFinding(
            q,
            qIndex,
            qHash,
            'MISSING_SOURCE_OR_YEAR',
            'warn',
            '真题类来源缺少明确年份（如 2023），难以追溯考纲时效',
            `来源：${examSources.map((s) => s.title).join('、')}`,
            matchedStdIds,
          );
        }
      }
    }

    // 规则 #7：AI 来源标识隔离
    const isAiOrigin = isAiSimulated(linkedSources) || generatorLooksAi;
    if (isAiOrigin && q.reviewStatus !== 'reviewed') {
      pushFinding(
        q,
        qIndex,
        qHash,
        'AI_ORIGIN_ISOLATION',
        'info',
        'AI 生成题目未经人工复核，已标记隔离待审',
        isAiSimulated(linkedSources)
          ? '关联来源含 kind=ai_generated'
          : `批次 generator=${ctx.generator ?? ''}`,
        matchedStdIds,
      );
    }

    // 规则 #8：未匹配本地知识标准标待审（仅在本科目已加载至少 1 张标准卡时触发）
    const subjectActiveStandards = standardsBySubject.get(q.subjectId) ?? [];
    if (subjectActiveStandards.length > 0 && matchedStandards.length === 0) {
      pushFinding(
        q,
        qIndex,
        qHash,
        'UNMATCHED_STANDARD',
        'info',
        '未匹配本科目已导入的知识标准卡，待人工归类或核校',
        `科目 ${q.subjectId} 当前有 ${subjectActiveStandards.length} 张标准卡，本题未显式绑定且未命中触发词`,
        [],
      );
    }
  });

  return {
    findings,
    findingsByQuestionId,
    summary: {
      totalQuestions: questions.length,
      flaggedQuestions: Object.keys(findingsByQuestionId).length,
      totalFindings: findings.length,
      bySeverity,
      byRule,
    },
  };
}

export const AUDIT_RULE_LABELS: Record<AuditRuleCode, string> = {
  TRUNCATED_OR_INCOMPLETE: '题干/解析残缺',
  DUPLICATE_CONTENT: '重复/近似题',
  STALE_LAW_VERSION: '旧法效期告警',
  STANDARD_CONFLICT: '与知识标准冲突',
  KNOWN_CONTROVERSY: '已知学说争议',
  MISSING_SOURCE_OR_YEAR: '来源/年份缺失',
  AI_ORIGIN_ISOLATION: 'AI 来源待复核',
  UNMATCHED_STANDARD: '未匹配知识标准',
};

export const AUDIT_SEVERITY_LABELS: Record<AuditSeverity, string> = {
  error: '阻断',
  warn: '告警',
  info: '提示',
};

export const AUDIT_SEVERITY_TONE: Record<AuditSeverity, 'bad' | 'warn' | 'neutral'> = {
  error: 'bad',
  warn: 'warn',
  info: 'neutral',
};

/** 将规则引擎产出转换为可落库的 `AuditQueueItem` 列表。 */
export function findingsToAuditQueueItems(
  findings: readonly AuditFinding[],
  meta: { bankId: string; importBatchId?: string; now?: number },
): AuditQueueItem[] {
  const now = meta.now ?? Date.now();
  return findings.map((f) => ({
    id: f.id,
    bankId: meta.bankId,
    importBatchId: meta.importBatchId ?? '',
    questionId: f.questionId,
    questionIndex: f.questionIndex,
    questionContentHash: f.questionContentHash,
    ruleCode: f.ruleCode,
    severity: f.severity,
    summary: f.summary,
    evidence: f.evidence,
    matchedStandardIds: f.matchedStandardIds,
    status: 'open',
    createdAt: now,
    updatedAt: now,
    resolvedAt: null,
  }));
}
