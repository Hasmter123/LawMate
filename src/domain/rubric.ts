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
