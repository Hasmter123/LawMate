/**
 * 主观题三段论采分点判分引擎（纯函数）。
 *
 * 设计约束（见 docs/04-评分规则.md 第 6 节 与 docs/adr/0012-subjective-rubric.md）：
 * 1. 纯函数：不读系统时间、不碰数据库、不 import React/Dexie。
 * 2. 数据错误（`invalid`）与答错（`wrong`）严格分开：前者是题目或自评数据异常，不能算用户不会。
 * 3. `unanswered` 不等于 `wrong`：完全没有自评记录视为跳过，不计入错题与分母。
 * 4. 三态给分系数：hit = 1.0，partial = 0.5，miss = 0。
 * 5. 学说争议不机械扣分：disputed 点若判 miss，输出 disputeHints 供 UI 引导改判。
 * 6. 部分缺失自评按 miss 计，且 incomplete = true。
 * 7. scoreAwarded = rawScore / maxScore（0–1 比例，沿用既有统计口径）。
 */
import type {
  AttemptVerdict,
  KnowledgeStandard,
  RubricAlternative,
  RubricCredit,
  RubricDimension,
  RubricHit,
  RubricPoint,
  RubricVerdict,
  SubjectiveRubric,
} from '@/schemas';
import { RUBRIC_DIMENSION_ORDER, subjectiveRubricSchema } from '@/schemas';

export interface RubricDimensionScore {
  dimension: RubricDimension;
  awarded: number;
  max: number;
  hitCount: number;
  pointCount: number;
}

export interface LostRubricPoint {
  pointId: string;
  dimension: RubricDimension;
  label: string;
  lossReason: string;
  hint?: string;
}

export interface RubricDisputeHint {
  pointId: string;
  note: string;
  alternatives: RubricAlternative[];
}

export interface RubricScoreResult {
  verdict: AttemptVerdict;
  /** 得分率 0–1 */
  scoreAwarded: number;
  /** 实得分数总计 */
  rawScore: number;
  /** 满分 */
  maxScore: number;
  /** 各维度得分小计（仅包含题中实际存在的维度，按三段论固定顺序） */
  dimensions: RubricDimensionScore[];
  /** 失分采分点明细（未中或半对的非 0 分采分点） */
  lostPoints: LostRubricPoint[];
  /** 学说争议提示（未命中的争议点，供 UI 引导改判） */
  disputeHints: RubricDisputeHint[];
  /** 是否存在未自评的采分点 */
  incomplete: boolean;
  /** 数据错误说明（invalid 时给出） */
  dataError?: string;
}

/**
 * 为主观题采分点生成初始（空）自评记录。
 * 默认全置为未中（miss）、实得分 0、无争议覆盖。
 */
export function emptyVerdicts(rubric: SubjectiveRubric): RubricVerdict[] {
  if (!rubric || !Array.isArray(rubric.points)) return [];
  return rubric.points.map((point) => ({
    pointId: point.id,
    hit: 'miss' as const,
    score: 0,
    disputedOverride: false,
  }));
}

/**
 * 按学说争议替代观点对采分点进行改判。
 * 改判后 disputedOverride 设为 true，并根据 credit 计算档位与实得分。
 */
export function applyDispute(point: RubricPoint, credit: RubricCredit): RubricVerdict {
  const hit: RubricHit = credit === 'full' ? 'hit' : credit === 'partial' ? 'partial' : 'miss';
  const score = credit === 'full' ? point.maxScore : credit === 'partial' ? point.maxScore * 0.5 : 0;
  return {
    pointId: point.id,
    hit,
    score,
    disputedOverride: true,
  };
}

function getLossHint(
  hit: RubricHit | 'missing',
  dimension: RubricDimension,
  hasDispute: boolean,
): string | undefined {
  if (hit === 'missing') {
    return '未自评';
  }
  if (hit === 'partial') {
    switch (dimension) {
      case 'basis':
        return '依据偏差';
      case 'conclusion':
        return '结论偏差';
      case 'analysis':
        return '说理偏差';
    }
  }
  if (hit === 'miss' && hasDispute) {
    return '存在学说争议，可参考替代观点';
  }
  return undefined;
}

/**
 * 主观题判分核心纯函数。
 *
 * @param rubric 题目采分点规则
 * @param verdicts 用户自评记录明细
 */
export function scoreRubric(
  rubric: SubjectiveRubric,
  verdicts: readonly RubricVerdict[] = [],
): RubricScoreResult {
  // 1. 校验 rubric 自身是否合法
  const rubricParsed = subjectiveRubricSchema.safeParse(rubric);
  if (!rubricParsed.success) {
    const errorMsg = rubricParsed.error.issues.map((i) => i.message).join('；');
    return {
      verdict: 'invalid',
      scoreAwarded: 0,
      rawScore: 0,
      maxScore: rubric?.maxScore ?? 0,
      dimensions: [],
      lostPoints: [],
      disputeHints: [],
      incomplete: false,
      dataError: `采分点规则不合法：${errorMsg}`,
    };
  }

  // 2. 校验自评记录引用的 pointId
  const validPointIds = new Set(rubric.points.map((p) => p.id));
  const unknownPointIds = verdicts.filter((v) => !validPointIds.has(v.pointId)).map((v) => v.pointId);
  if (unknownPointIds.length > 0) {
    return {
      verdict: 'invalid',
      scoreAwarded: 0,
      rawScore: 0,
      maxScore: rubric.maxScore,
      dimensions: [],
      lostPoints: [],
      disputeHints: [],
      incomplete: false,
      dataError: `自评记录引用了不存在的采分点：${unknownPointIds.join('、')}`,
    };
  }

  // 校验自评记录是否存在重复 pointId
  const verdictPointIds = verdicts.map((v) => v.pointId);
  const duplicatePointIds = verdictPointIds.filter((id, idx) => verdictPointIds.indexOf(id) !== idx);
  if (duplicatePointIds.length > 0) {
    const uniqueDuplicates = [...new Set(duplicatePointIds)];
    return {
      verdict: 'invalid',
      scoreAwarded: 0,
      rawScore: 0,
      maxScore: rubric.maxScore,
      dimensions: [],
      lostPoints: [],
      disputeHints: [],
      incomplete: false,
      dataError: `自评记录采分点 id 重复：${uniqueDuplicates.join('、')}`,
    };
  }

  // 3. 完全没有自评记录 → 'unanswered'
  if (verdicts.length === 0) {
    const emptyDimensions: RubricDimensionScore[] = [];
    for (const dim of RUBRIC_DIMENSION_ORDER) {
      const dimPoints = rubric.points.filter((p) => p.dimension === dim);
      if (dimPoints.length === 0) continue;
      const dimMax = dimPoints.reduce((sum, p) => sum + p.maxScore, 0);
      emptyDimensions.push({
        dimension: dim,
        awarded: 0,
        max: dimMax,
        hitCount: 0,
        pointCount: dimPoints.length,
      });
    }

    return {
      verdict: 'unanswered',
      scoreAwarded: 0,
      rawScore: 0,
      maxScore: rubric.maxScore,
      dimensions: emptyDimensions,
      lostPoints: [],
      disputeHints: [],
      incomplete: false,
    };
  }

  // 4. 计算各采分点得分与失分
  const verdictMap = new Map<string, RubricVerdict>();
  for (const v of verdicts) {
    verdictMap.set(v.pointId, v);
  }

  let incomplete = false;
  let rawScore = 0;
  const lostPoints: LostRubricPoint[] = [];
  const disputeHints: RubricDisputeHint[] = [];

  for (const point of rubric.points) {
    const v = verdictMap.get(point.id);
    let pointAwarded = 0;

    if (!v) {
      // 缺失自评：按 miss 计，且标记 incomplete
      incomplete = true;
      if (point.maxScore > 0) {
        lostPoints.push({
          pointId: point.id,
          dimension: point.dimension,
          label: point.label,
          lossReason: point.lossReason,
          hint: getLossHint('missing', point.dimension, point.disputed !== null),
        });
      }
      if (point.disputed !== null) {
        disputeHints.push({
          pointId: point.id,
          note: point.disputed.note,
          alternatives: point.disputed.alternatives,
        });
      }
    } else {
      if (v.hit === 'hit') {
        pointAwarded = point.maxScore;
      } else if (v.hit === 'partial') {
        pointAwarded = point.maxScore * 0.5;
        if (point.maxScore > 0) {
          lostPoints.push({
            pointId: point.id,
            dimension: point.dimension,
            label: point.label,
            lossReason: point.lossReason,
            hint: getLossHint('partial', point.dimension, point.disputed !== null),
          });
        }
      } else {
        // miss
        pointAwarded = 0;
        if (point.maxScore > 0) {
          lostPoints.push({
            pointId: point.id,
            dimension: point.dimension,
            label: point.label,
            lossReason: point.lossReason,
            hint: getLossHint('miss', point.dimension, point.disputed !== null && !v.disputedOverride),
          });
        }
        if (point.disputed !== null && !v.disputedOverride) {
          disputeHints.push({
            pointId: point.id,
            note: point.disputed.note,
            alternatives: point.disputed.alternatives,
          });
        }
      }
    }

    rawScore += pointAwarded;
  }

  // 5. 汇总各维度得分
  const dimensions: RubricDimensionScore[] = [];
  for (const dim of RUBRIC_DIMENSION_ORDER) {
    const dimPoints = rubric.points.filter((p) => p.dimension === dim);
    if (dimPoints.length === 0) continue; // 某维度无采分点：不计入分母，不显示 0/0

    let dimAwarded = 0;
    let dimMax = 0;
    let dimHitCount = 0;

    for (const p of dimPoints) {
      dimMax += p.maxScore;
      const v = verdictMap.get(p.id);
      if (v) {
        if (v.hit === 'hit') {
          dimAwarded += p.maxScore;
          dimHitCount += 1;
        } else if (v.hit === 'partial') {
          dimAwarded += p.maxScore * 0.5;
        }
      }
    }

    dimensions.push({
      dimension: dim,
      awarded: dimAwarded,
      max: dimMax,
      hitCount: dimHitCount,
      pointCount: dimPoints.length,
    });
  }

  // 6. 得分率计算
  const maxScore = rubric.maxScore;
  let scoreAwarded = maxScore > 0 ? rawScore / maxScore : 0;
  if (scoreAwarded >= 1 || Math.abs(rawScore - maxScore) < 1e-9) {
    scoreAwarded = 1;
  } else if (scoreAwarded <= 0) {
    scoreAwarded = 0;
  }

  // 7. verdict 映射
  let verdict: AttemptVerdict;
  if (scoreAwarded === 1) {
    verdict = 'correct';
  } else if (scoreAwarded > 0) {
    verdict = 'partial';
  } else {
    // rawScore == 0 且有自评记录（verdicts.length > 0）
    verdict = 'wrong';
  }

  return {
    verdict,
    scoreAwarded,
    rawScore,
    maxScore,
    dimensions,
    lostPoints,
    disputeHints,
    incomplete,
  };
}

export interface StandardQuestionDisputeHint {
  standardId: string;
  title: string;
  alternativeViews: KnowledgeStandard['alternativeViews'];
}

export interface HydrateRubricDisputesOptions {
  /** 显式采分点绑定：`pointId -> standardIds[]`；未绑定的采分点绝不会被无差别塞入争议。 */
  pointStandardBindings?: ReadonlyMap<string, readonly string[]> | Readonly<Record<string, readonly string[]>>;
  /** 若调用方已明确指出要挂载争议的具体 `pointId` 列表，仅允许作用于这些采分点。 */
  targetPointIds?: readonly string[];
}

export interface HydrateRubricDisputesResult {
  rubric: SubjectiveRubric;
  /** 本次成功补齐争议替代口径的采分点 ID。 */
  hydratedPointIds: string[];
  /** 因已有手工 `point.disputed` 而跳过、绝不覆盖的采分点 ID。 */
  skippedExistingPointIds: string[];
  /** 未精准绑定到具体采分点的题级争议提示（供 UI 渲染「查看关联标准卡争议」入口）。 */
  questionLevelHints: StandardQuestionDisputeHint[];
}

/**
 * 保守地将知识标准卡的 `alternativeViews` 映射到主观题 `RubricPoint.disputed`（纯函数，不改入参）。
 *
 * 严格约束：
 * 1. 仅在显式绑定 `pointStandardBindings[point.id]` 或显式传入 `targetPointIds` 时才写入对应采分点，
 *    禁止无差别把整张标准卡争议塞进全部采分点（例如纯法条援引点）；
 * 2. 若 `point.disputed` 已有值，绝不覆盖手工维护的数据；
 * 3. 未绑定到具体采分点的含争议标准卡，仅作为 `questionLevelHints` 返回供 UI 展示提示入口。
 */
export function hydrateRubricDisputesFromStandards(
  rubric: SubjectiveRubric,
  standards: readonly KnowledgeStandard[],
  options: HydrateRubricDisputesOptions = {},
): HydrateRubricDisputesResult {
  const controversialById = new Map<string, KnowledgeStandard>();
  for (const std of standards) {
    if (std.status === 'active' && std.alternativeViews.length > 0) {
      controversialById.set(std.id, std);
    }
  }

  const targetSet = options.targetPointIds ? new Set(options.targetPointIds) : null;
  const getBoundIds = (pointId: string): readonly string[] | undefined => {
    const bindings = options.pointStandardBindings;
    if (!bindings) return undefined;
    if (bindings instanceof Map) return bindings.get(pointId);
    return (bindings as Readonly<Record<string, readonly string[]>>)[pointId];
  };

  const hydratedPointIds: string[] = [];
  const skippedExistingPointIds: string[] = [];
  const boundStandardIdsUsed = new Set<string>();

  const nextPoints: RubricPoint[] = rubric.points.map((point) => {
    const explicitIds = getBoundIds(point.id);
    const isExplicitTarget = Boolean(
      (explicitIds && explicitIds.length > 0) || (targetSet && targetSet.has(point.id)),
    );
    if (!isExplicitTarget) return point;

    const matchedStandards: KnowledgeStandard[] = [];
    if (explicitIds && explicitIds.length > 0) {
      for (const sid of explicitIds) {
        const std = controversialById.get(sid);
        if (std) matchedStandards.push(std);
      }
    } else if (targetSet && targetSet.has(point.id)) {
      matchedStandards.push(...controversialById.values());
    }

    if (matchedStandards.length === 0) return point;
    for (const s of matchedStandards) boundStandardIdsUsed.add(s.id);

    // 绝不覆盖既有手工维护的 point.disputed
    if (point.disputed !== null && point.disputed !== undefined) {
      skippedExistingPointIds.push(point.id);
      return point;
    }

    const alternatives: RubricAlternative[] = [];
    const seenLabels = new Set<string>();
    for (const std of matchedStandards) {
      for (const view of std.alternativeViews) {
        const label = `${view.school}：${view.conclusion}`.slice(0, 300);
        if (seenLabels.has(label)) continue;
        seenLabels.add(label);
        alternatives.push({ label, credit: view.credit });
        if (alternatives.length >= 5) break;
      }
      if (alternatives.length >= 5) break;
    }

    if (alternatives.length === 0) return point;

    const noteParts = matchedStandards.map((s) => {
      const firstNote = s.alternativeViews.find((v) => v.note.trim().length > 0)?.note.trim();
      return firstNote ? `${s.title}：${firstNote}` : `关联标准「${s.title}」存在学说争议，可按替代口径改判`;
    });

    hydratedPointIds.push(point.id);
    return {
      ...point,
      disputed: {
        note: noteParts.join('；').slice(0, 500),
        alternatives,
      },
    };
  });

  const questionLevelHints: StandardQuestionDisputeHint[] = [];
  for (const std of controversialById.values()) {
    if (!boundStandardIdsUsed.has(std.id)) {
      questionLevelHints.push({
        standardId: std.id,
        title: std.title,
        alternativeViews: std.alternativeViews,
      });
    }
  }

  return {
    rubric: {
      ...rubric,
      points: nextPoints,
    },
    hydratedPointIds,
    skippedExistingPointIds,
    questionLevelHints,
  };
}
