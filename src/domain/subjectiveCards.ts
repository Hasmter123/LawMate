import { splitCaseMaterial } from '@/domain/caseMaterial';
import type { RubricScoreResult } from '@/domain/rubric';
import {
  cardSchema,
  type Card,
  type Question,
  type RubricDimension,
  type RubricPoint,
  type Source,
} from '@/schemas';

export type SubjectiveCardSegment = RubricDimension | 'summary';

/** 三段论制卡固定顺序：大前提（法条规则）→ 小前提（案情涵摄）→ 结论（核心判断）。 */
export const SYLLOGISM_CARD_ORDER: readonly RubricDimension[] = ['basis', 'analysis', 'conclusion'];

export const SYLLOGISM_SEGMENT_LABELS: Record<SubjectiveCardSegment, string> = {
  basis: '大前提 · 法条与规则',
  analysis: '小前提 · 案情涵摄与分析',
  conclusion: '结论 · 核心判断',
  summary: '三段论要点总卡',
};

export interface BuildSubjectiveCardsInput {
  question: Question;
  scoreResult: RubricScoreResult;
  sources?: readonly Source[];
  now: number;
}

/**
 * 确定性卡片 ID：`cd_<questionId>_<segment>`，严格满足 idSchema（≤64 字符），
 * 用于「题目 ID + 段落标识」级幂等去重，无需新增 IndexedDB 索引。
 */
export function makeSubjectiveCardId(questionId: string, segment: SubjectiveCardSegment): string {
  const prefix = 'cd_';
  const suffix = `_${segment}`;
  const maxBody = 64 - prefix.length - suffix.length;
  const body = questionId.length > maxBody ? questionId.slice(0, maxBody) : questionId;
  return `${prefix}${body}${suffix}`;
}

function extractPromptSummary(stem: string): string {
  const split = splitCaseMaterial(stem, 'subjective');
  const raw = (split.prompt || split.material || stem).replace(/^【(?:问题|设问)】\s*/, '').trim();
  const compact = raw.replace(/\s+/g, ' ');
  return compact.length > 140 ? `${compact.slice(0, 140)}…` : compact;
}

const STATUTE_CITATION_RE = /《[^》]{1,24}》(?:第[零一二三四五六七八九十百千0-9]+条(?:之一|之二|之三)?(?:[、，]第[零一二三四五六七八九十百千0-9]+条(?:之一|之二|之三)?)*)?/g;

function extractStatuteRefs(question: Question, sources: readonly Source[] = []): string[] {
  const refs = new Set<string>();
  for (const s of sources) {
    if (s.locator.trim()) refs.add(s.locator.trim());
  }
  const textPool = [
    question.analysis,
    ...(question.rubric?.points.map((p) => `${p.label} ${p.lossReason}`) ?? []),
  ].join('\n');
  for (const m of textPool.matchAll(STATUTE_CITATION_RE)) {
    const hit = m[0]?.trim();
    if (hit) refs.add(hit);
  }
  return [...refs];
}

function formatPoints(points: readonly RubricPoint[]): string {
  return points
    .map((p) => {
      const scoreTag = p.maxScore > 0 ? `（${p.maxScore}分）` : '';
      return `· ${p.label}${scoreTag}\n  失分提示：${p.lossReason}`;
    })
    .join('\n');
}

function buildCard(
  question: Question,
  segment: SubjectiveCardSegment,
  front: string,
  back: string,
  now: number,
): Card {
  return cardSchema.parse({
    id: makeSubjectiveCardId(question.id, segment),
    refType: 'question',
    refId: question.id,
    subjectId: question.subjectId,
    front: front.trim().slice(0, 500),
    back: back.trim().slice(0, 4000),
    state: 'new',
    dueAt: now,
    intervalDays: 0,
    ease: 2.5,
    reps: 0,
    lapses: 0,
    lastReviewedAt: null,
    suspendedReason: '',
    createdAt: now,
    updatedAt: now,
  });
}

/**
 * 纯函数：根据主观题三段论自评结果精准生成 SM-2 记忆卡。
 *
 * 1. 若存在未完全命中（awarded < max）的段落，仅针对缺失/未满分段落各生成 1 张独立记忆卡；
 * 2. 若三段全部命中（且评分有效），生成 1 张精简版「三段论要点总卡」。
 */
export function buildSubjectiveCards(input: BuildSubjectiveCardsInput): Card[] {
  const { question, scoreResult, sources = [], now } = input;
  const rubric = question.rubric;
  if (!rubric || scoreResult.verdict === 'invalid') return [];

  const promptSummary = extractPromptSummary(question.stem);
  const statuteRefs = extractStatuteRefs(question, sources);
  const statuteLine = statuteRefs.length > 0 ? `对应法条引用：${statuteRefs.join('；')}` : '';

  const dimScoreMap = new Map(scoreResult.dimensions.map((d) => [d.dimension, d]));
  const missingDimensions = SYLLOGISM_CARD_ORDER.filter((dim) => {
    const score = dimScoreMap.get(dim);
    return score !== undefined && score.max > 0 && score.awarded < score.max;
  });

  if (missingDimensions.length > 0) {
    return missingDimensions.map((dim) => {
      const dimPoints = rubric.points.filter((p) => p.dimension === dim);
      const label = SYLLOGISM_SEGMENT_LABELS[dim];
      const front = `【${label}】\n${promptSummary}`;
      const backParts = [
        `${label} · 采分点原文：`,
        formatPoints(dimPoints),
        ...(statuteLine ? [statuteLine] : []),
      ];
      return buildCard(question, dim, front, backParts.join('\n\n'), now);
    });
  }

  // 三段全部命中：生成 1 张精简版「三段论要点总卡」
  const summarySections = SYLLOGISM_CARD_ORDER.map((dim) => {
    const dimPoints = rubric.points.filter((p) => p.dimension === dim);
    if (dimPoints.length === 0) return '';
    const bullets = dimPoints.map((p) => `· ${p.label}`).join('\n');
    return `【${SYLLOGISM_SEGMENT_LABELS[dim]}】\n${bullets}`;
  }).filter(Boolean);

  const summaryBack = [...summarySections, ...(statuteLine ? [statuteLine] : [])].join('\n\n');
  const summaryFront = `【${SYLLOGISM_SEGMENT_LABELS.summary}】\n${promptSummary}`;
  return [buildCard(question, 'summary', summaryFront, summaryBack, now)];
}
