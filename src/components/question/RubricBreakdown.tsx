import { Badge } from '@/components/Badge';
import { DimensionScoreBars } from '@/components/question/RubricScoreBars';
import { formatScore } from '@/lib/score';
import { scoreRubric } from '@/domain/rubric';
import type { RubricHit, RubricVerdict, SubjectiveRubric } from '@/schemas';
import { RUBRIC_DIMENSION_ORDER, rubricDimensionLabel } from '@/schemas';

const HIT_TONE: Record<RubricHit, 'good' | 'warn' | 'bad'> = {
  hit: 'good',
  partial: 'warn',
  miss: 'bad',
};
const HIT_LABEL: Record<RubricHit, string> = { hit: '命中', partial: '半对', miss: '未中' };

/**
 * 结果页的主观题得分拆解：三段得分条（一行一段）+ 逐采分点得分与失分原因。
 * 扁平结构，不套卡片。
 *
 * 语义：verdicts 为空数组 = 用户跳过（unanswered），只提示“未作答”，不展示逐点判定——
 * 否则会把“没做”误显示成“全部未中”（见 scoreRubric 与 recordAnswer 的判分语义约束）。
 */
export function RubricBreakdown({
  rubric,
  verdicts,
}: {
  rubric: SubjectiveRubric;
  verdicts: RubricVerdict[];
}) {
  const result = scoreRubric(rubric, verdicts);

  if (result.verdict === 'invalid') {
    return <p className="text-xs text-bad">采分点数据异常，未计分：{result.dataError}</p>;
  }
  if (result.verdict === 'unanswered') {
    return <p className="text-xs text-muted">本题未作答：不计分，也不进错题集。</p>;
  }

  const verdictMap = new Map(verdicts.map((v) => [v.pointId, v]));

  return (
    <div className="space-y-4 text-xs" data-testid="rubric-breakdown">
      <div>
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <span className="whitespace-nowrap font-medium text-ink">采分点得分</span>
          <span className="whitespace-nowrap tabular-nums font-medium text-accent">
            {formatScore(result.rawScore)} / {formatScore(result.maxScore)} 分
          </span>
        </div>
        <DimensionScoreBars dimensions={result.dimensions} />
      </div>

      {RUBRIC_DIMENSION_ORDER.map((dim) => {
        const points = rubric.points.filter((p) => p.dimension === dim);
        if (points.length === 0) return null;
        return (
          <section key={dim}>
            <h3 className="whitespace-nowrap border-b border-line pb-1 font-semibold text-ink-2">
              {rubricDimensionLabel[dim]}
            </h3>
            <ul className="divide-y divide-line">
              {points.map((point) => {
                const v = verdictMap.get(point.id);
                const hit: RubricHit = v?.hit ?? 'miss';
                // 优先用落库的实得分（rubric 日后修订也不影响复盘）
                const got = v?.score ?? 0;
                return (
                  <li key={point.id} className="py-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <span className="min-w-0 flex-1 leading-relaxed text-ink">{point.label}</span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        {v?.disputedOverride ? <Badge tone="warn">争议改判</Badge> : null}
                        <Badge tone={HIT_TONE[hit]}>{HIT_LABEL[hit]}</Badge>
                        <span className="min-w-[3.5rem] whitespace-nowrap text-right tabular-nums text-ink-2">
                          {formatScore(got)} / {formatScore(point.maxScore)} 分
                        </span>
                      </span>
                    </div>
                    {hit !== 'hit' && point.maxScore > 0 ? (
                      <p className="mt-1 leading-relaxed text-muted">
                        <span className="whitespace-nowrap font-medium text-bad">失分原因：</span>
                        {point.lossReason}
                      </p>
                    ) : null}
                    {v?.disputedOverride ? (
                      <p className="mt-1 leading-relaxed text-warn">已按学说争议的替代观点认定给分（留痕）</p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
