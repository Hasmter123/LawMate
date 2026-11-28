/**
 * 主观题采分点（rubric）。
 *
 * 设计口径（见 docs/04-评分规则.md 第 6 节）：
 * 1. 一个主观题的满分由若干**采分点**构成，每个采分点归属一个**三段论维度**：
 *    conclusion（结论）/ basis（法条或理论依据）/ analysis（案情结合分析）。
 * 2. 采分点由人写死，判定由用户逐点自评（命中 / 半对 / 未中），本文件只描述数据，不含算法。
 * 3. 学说争议不机械扣分：争议采分点带 `disputed`，判未中时给提示与替代口径，而不是直接算 0。
 * 4. 分值之和必须等于满分，否则视为**数据错误**（invalid），不能算用户答错。
 */
import { z } from 'zod';

/** 三段论维度。 */
export const rubricDimensionSchema = z.enum(['conclusion', 'basis', 'analysis']);
export type RubricDimension = z.infer<typeof rubricDimensionSchema>;

/** 争议口径下该替代观点能拿到的分值档。 */
export const rubricCreditSchema = z.enum(['full', 'partial', 'none']);
export type RubricCredit = z.infer<typeof rubricCreditSchema>;

export const rubricAlternativeSchema = z.object({
  /** 替代观点的一句话表述，例如「认定过失致人死亡罪」。 */
  label: z.string().trim().min(1).max(300),
  /** 按此观点应得的分值档。 */
  credit: rubricCreditSchema,
});
export type RubricAlternative = z.infer<typeof rubricAlternativeSchema>;

/** 采分点的学说争议：存在即表示「答成替代观点不应被机械扣分」。 */
export const rubricDisputeSchema = z.object({
  note: z.string().trim().min(1).max(500),
  alternatives: z.array(rubricAlternativeSchema).min(1).max(5),
});
export type RubricDispute = z.infer<typeof rubricDisputeSchema>;

export const rubricPointSchema = z.object({
  /** 题内唯一，供自评记录引用；小写字母/数字/下划线/连字符。 */
  id: z
    .string()
    .trim()
    .min(1)
    .max(32)
    .regex(/^[a-z0-9_-]+$/, '采分点 id 只允许小写字母、数字、下划线、连字符'),
  dimension: rubricDimensionSchema,
  /** 采分点描述，直接展示给用户（「认定构成故意伤害罪（轻伤）」）。 */
  label: z.string().trim().min(1).max(200),
  /** 该点满分；0 分点只用于说明，不计分。 */
  maxScore: z.number().int().min(0).max(20),
  /** 未命中时展示的失分原因，必须具体到「缺什么」，不能只写「未得分」。 */
  lossReason: z.string().trim().min(1).max(300),
  /** 可选：将来做「关键词建议分」用，当前不参与算分。 */
  keywords: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  /** null = 无争议。 */
  disputed: rubricDisputeSchema.nullable().default(null),
});
export type RubricPoint = z.infer<typeof rubricPointSchema>;

export const subjectiveRubricSchema = z
  .object({
    /** 采分点分值之和必须等于它。 */
    maxScore: z.number().int().positive().max(100),
    points: z.array(rubricPointSchema).min(1).max(30),
  })
  .superRefine((rubric, ctx) => {
    const seen = new Set<string>();
    for (const point of rubric.points) {
      if (seen.has(point.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['points'],
          message: `采分点 id 重复：${point.id}`,
        });
      }
      seen.add(point.id);
    }

    const sum = rubric.points.reduce((acc, p) => acc + p.maxScore, 0);
    if (sum !== rubric.maxScore) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['maxScore'],
        message: `采分点分值之和 ${sum} 与满分 ${rubric.maxScore} 不一致`,
      });
    }

    // 三段论的「结论」是主观题的骨架：没有结论就不成其为三段论判断。
    if (!rubric.points.some((p) => p.dimension === 'conclusion')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['points'],
        message: '至少需要一个「结论」维度的采分点',
      });
    }
  });
export type SubjectiveRubric = z.infer<typeof subjectiveRubricSchema>;

/** 自评三态：命中 / 半对 / 未中。 */
export const rubricHitSchema = z.enum(['hit', 'partial', 'miss']);
export type RubricHit = z.infer<typeof rubricHitSchema>;

/** 用户对某采分点的自评记录（随作答落库，不单独建表）。 */
export const rubricVerdictSchema = z.object({
  pointId: z.string().trim().min(1).max(32),
  hit: rubricHitSchema,
  /** 该点实得分 = maxScore × 档位系数，落库值以便复盘时不受 rubric 改动影响。 */
  score: z.number().min(0).max(20),
  /** 用户是否按争议口径修正过判定。修正必须留痕，否则无法区分「本来如此」与「事后通融」。 */
  disputedOverride: z.boolean().default(false),
});
export type RubricVerdict = z.infer<typeof rubricVerdictSchema>;

export const rubricDimensionLabel: Record<RubricDimension, string> = {
  conclusion: '结论',
  basis: '法条 / 理论依据',
  analysis: '案情结合分析',
};

/** 维度顺序固定，UI 与报告都按此序展示三段论。 */
export const RUBRIC_DIMENSION_ORDER: readonly RubricDimension[] = [
  'conclusion',
  'basis',
  'analysis',
];
