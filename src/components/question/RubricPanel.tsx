import { Badge } from '@/components/Badge';
import { DimensionScoreBars } from '@/components/question/RubricScoreBars';
import { formatScore } from '@/lib/score';
import { applyDispute, scoreRubric } from '@/domain/rubric';
import type {
  RubricCredit,
  RubricHit,
  RubricPoint,
  RubricVerdict,
  SubjectiveRubric,
} from '@/schemas';
import { RUBRIC_DIMENSION_ORDER, rubricDimensionLabel } from '@/schemas';

export interface RubricPanelProps {
  rubric: SubjectiveRubric;
  verdicts: RubricVerdict[];
  onChange?: (verdicts: RubricVerdict[]) => void;
  readOnly?: boolean;
}

const HIT_LABELS: Record<RubricHit, string> = {
  hit: '命中',
  partial: '半对',
  miss: '未中',
};

const HIT_ACTIVE_CLASS: Record<RubricHit, string> = {
  hit: 'border-good/60 bg-good/10 text-good font-medium',
  partial: 'border-warn/60 bg-warn/10 text-warn font-medium',
  miss: 'border-bad/60 bg-bad/10 text-bad font-medium',
};

const CREDIT_LABELS: Record<RubricCredit, string> = {
  full: '得满分',
  partial: '得半分',
  none: '不得分',
};

/**
 * 主观题三段论采分点自评面板。
 *
 * - 按 conclusion / basis / analysis 三段分组，每个采分点三态（命中 / 半对 / 未中）可切换；
 * - 争议采分点判为未中时，展示 scoreRubric 给出的 disputeHints（说明 + 替代观点），
 *   并提供「按争议口径改判」：改判走 applyDispute，verdict 带 disputedOverride=true 留痕；
 * - 版式：扁平分组 + 分隔线，不做卡片嵌套。
 *
 * 判分语义硬约束（调用方必须遵守，这里只负责自评，不负责提交）：
 * 1. 用户点「跳过 / 未作答」=> 提交空数组 []，scoreRubric 返回 unanswered，不进错题集；
 * 2. 用户提交作答后进入自评、若一个点都没命中 => 提交 emptyVerdicts(rubric)，返回 wrong；
 * 3. 两者不得混用，也不得用 emptyVerdicts 代表“跳过”。
 */
export function RubricPanel({ rubric, verdicts, onChange, readOnly = false }: RubricPanelProps) {
  const verdictMap = new Map<string, RubricVerdict>(verdicts.map((v) => [v.pointId, v]));
  const result = scoreRubric(rubric, verdicts);
  const hintMap = new Map(result.disputeHints.map((h) => [h.pointId, h]));
  const editable = !readOnly && Boolean(onChange);

  /** 未自评的点按“未中”补齐，保证提交的始终是完整的逐点记录（而不是 []）。 */
  function withReplacement(next: RubricVerdict): RubricVerdict[] {
    return rubric.points.map((p) =>
      p.id === next.pointId
        ? next
        : (verdictMap.get(p.id) ?? { pointId: p.id, hit: 'miss', score: 0, disputedOverride: false }),
    );
  }

  function setHit(point: RubricPoint, hit: RubricHit) {
    if (!editable) return;
    const score = hit === 'hit' ? point.maxScore : hit === 'partial' ? point.maxScore * 0.5 : 0;
    // 手动切换视为重新自评：清除此前的争议改判标记
    onChange!(withReplacement({ pointId: point.id, hit, score, disputedOverride: false }));
  }

  function overrideDispute(point: RubricPoint, credit: RubricCredit) {
    if (!editable) return;
    onChange!(withReplacement(applyDispute(point, credit)));
  }

  return (
    <div className="space-y-5" data-testid="rubric-panel">
      <div>
        <div className="mb-2 flex items-baseline justify-between gap-2 text-xs">
          <span className="whitespace-nowrap font-medium text-ink">
            {readOnly ? '三段论得分' : '三段论自评小计'}
          </span>
          <span className="whitespace-nowrap tabular-nums font-medium text-accent">
            {formatScore(result.rawScore)} / {formatScore(result.maxScore)} 分
          </span>
        </div>
        <DimensionScoreBars dimensions={result.dimensions} />
      </div>

      {RUBRIC_DIMENSION_ORDER.map((dim) => {
        const dimPoints = rubric.points.filter((p) => p.dimension === dim);
        if (dimPoints.length === 0) return null;
        return (
          <section key={dim}>
            <h2 className="whitespace-nowrap border-b border-line pb-1 text-xs font-semibold text-ink-2">
              {rubricDimensionLabel[dim]}
            </h2>
            <ul className="divide-y divide-line">
              {dimPoints.map((point) => {
                const current = verdictMap.get(point.id);
                const hit: RubricHit = current?.hit ?? 'miss';
                const overridden = current?.disputedOverride ?? false;
                const hint = hintMap.get(point.id);
                return (
                  <li key={point.id} className="py-3 text-xs">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 leading-relaxed">
                        <span className="text-ink">{point.label}</span>
                        <span className="ml-1.5 whitespace-nowrap tabular-nums text-muted">
                          {formatScore(current?.score ?? 0)} / {formatScore(point.maxScore)} 分
                        </span>
                        {overridden ? (
                          <span className="ml-1.5 align-middle">
                            <Badge tone="warn">已按争议口径改判</Badge>
                          </span>
                        ) : null}
                      </div>
                      <div className="flex shrink-0 items-center gap-1" role="group" aria-label="自评档位">
                        {(['hit', 'partial', 'miss'] as const).map((h) => (
                          <button
                            key={h}
                            type="button"
                            disabled={!editable}
                            aria-pressed={hit === h}
                            onClick={() => setHit(point, h)}
                            className={`inline-flex h-7 items-center whitespace-nowrap rounded-ctl border px-2.5 text-[11px] transition-colors disabled:cursor-default ${
                              hit === h
                                ? HIT_ACTIVE_CLASS[h]
                                : 'border-line text-muted enabled:hover:border-line-strong enabled:hover:text-ink'
                            }`}
                          >
                            {HIT_LABELS[h]}
                          </button>
                        ))}
                      </div>
                    </div>

                    {hit !== 'hit' && point.maxScore > 0 ? (
                      <p className="mt-1.5 leading-relaxed text-muted">
                        <span className="whitespace-nowrap font-medium text-bad">失分原因：</span>
                        {point.lossReason}
                      </p>
                    ) : null}

                    {/* 争议说明只在“争议点判为未中”时出现（来自 scoreRubric.disputeHints） */}
                    {hint ? (
                      <div className="mt-2 border-l-2 border-warn/60 pl-3 leading-relaxed text-ink-2">
                        <p className="whitespace-nowrap font-medium text-warn">存在学说争议</p>
                        <p className="mt-0.5 text-muted">{hint.note}</p>
                        <ul className="mt-1.5 space-y-1.5">
                          {hint.alternatives.map((alt, i) => (
                            <li key={i} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                              <span className="min-w-0 flex-1">
                                {alt.label}
                                <span className="ml-1 whitespace-nowrap text-muted">（{CREDIT_LABELS[alt.credit]}）</span>
                              </span>
                              {editable ? (
                                <button
                                  type="button"
                                  onClick={() => overrideDispute(point, alt.credit)}
                                  className="shrink-0 whitespace-nowrap font-medium text-accent hover:underline"
                                >
                                  按争议口径改判
                                </button>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      </div>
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
