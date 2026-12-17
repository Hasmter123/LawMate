import { useState } from 'react';

import { Badge } from '@/components/Badge';
import { DimensionScoreBars } from '@/components/question/RubricScoreBars';
import { applyDispute, scoreRubric } from '@/domain/rubric';
import { formatScore } from '@/lib/score';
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
  /** 本题作答草稿（仅内存态对照，不落库）：提供后在顶部渲染一键展开/折叠的「我的草稿」悬浮对照条 */
  draftText?: string;
  /**
   * 交互自评态下已手动打分的采分点 ID 集合。
   * 未传（只读回看或旧调用方）时按 verdicts 原样展示；传入时未手动打分的点置为中性「待评」态。
   */
  evaluatedIds?: ReadonlySet<string>;
  onMarkEvaluated?: (pointId: string) => void;
}

const HIT_LABELS: Record<RubricHit, string> = {
  hit: '命中',
  partial: '半对',
  miss: '未中',
};

const HIT_ACTIVE_CLASS: Record<RubricHit, string> = {
  hit: 'border-good/60 bg-good/12 text-good font-semibold',
  partial: 'border-warn/60 bg-warn/12 text-warn font-semibold',
  miss: 'border-bad/60 bg-bad/12 text-bad font-semibold',
};

const CREDIT_LABELS: Record<RubricCredit, string> = {
  full: '得满分',
  partial: '得半分',
  none: '不得分',
};

/** 从争议说明中提取通说名称，用于在学说争议卡顶部明确标出「当前计分口径」。 */
function extractMainstreamDoctrine(note: string): string {
  const m = note.match(/([^\s。；：:（(，,]{2,12}说)（通说）/);
  if (m && m[1]) return `${m[1]}（通说）`;
  return '通说口径';
}

/** 从替代观点文案中提取学说简称（取冒号前，过长则截断）。 */
function extractAlternativeDoctrine(label: string): string {
  const head = label.split(/[：:]/)[0]?.trim() ?? '';
  if (head.length >= 2 && head.length <= 16) return head;
  return '争议替代口径';
}

/**
 * 主观题三段论采分点自评面板。
 *
 * - 顶部提供「我的草稿」悬浮对照条（一键展开/折叠，无需切回草稿页）；
 * - 每个采分点采用上下结构：全宽正文 + 底部独立右对齐 [命中][半对][未中] 按钮组；
 * - 未手动打分时呈中性「待评」态，「失分原因」仅在显式选定「半对」或「未中」时展开；
 * - 学说争议卡顶部标明「当前计分口径」，替代观点改为纵向全宽条目 + 底部独立「切换至此口径」按钮。
 */
export function RubricPanel({
  rubric,
  verdicts,
  onChange,
  readOnly = false,
  draftText,
  evaluatedIds,
  onMarkEvaluated,
}: RubricPanelProps) {
  const [draftOpen, setDraftOpen] = useState(false);
  const [selectedDoctrineByPoint, setSelectedDoctrineByPoint] = useState<Record<string, string>>({});

  const verdictMap = new Map<string, RubricVerdict>(verdicts.map((v) => [v.pointId, v]));
  const result = scoreRubric(rubric, verdicts);
  const hintMap = new Map(result.disputeHints.map((h) => [h.pointId, h]));
  const editable = !readOnly && Boolean(onChange);
  const trimmedDraft = (draftText ?? '').trim();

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
    onMarkEvaluated?.(point.id);
    setSelectedDoctrineByPoint((prev) => {
      if (!(point.id in prev)) return prev;
      const copy = { ...prev };
      delete copy[point.id];
      return copy;
    });
    // 手动切换视为重新自评：清除此前的争议改判标记
    onChange!(withReplacement({ pointId: point.id, hit, score, disputedOverride: false }));
  }

  function overrideDispute(point: RubricPoint, credit: RubricCredit, altLabel: string) {
    if (!editable) return;
    onMarkEvaluated?.(point.id);
    setSelectedDoctrineByPoint((prev) => ({
      ...prev,
      [point.id]: extractAlternativeDoctrine(altLabel),
    }));
    onChange!(withReplacement(applyDispute(point, credit)));
  }

  return (
    <div className="space-y-4" data-testid="rubric-panel">
      {/* 顶部小计 + 悬浮「我的草稿」一键对照条 */}
      <div className="sticky top-0 z-10 -mx-1 rounded-ctl border border-line bg-paper/95 px-3 py-2.5 backdrop-blur-md">
        <div className="mb-2 flex items-center justify-between gap-2 text-xs">
          <div className="flex min-w-0 items-center gap-2">
            <span className="shrink-0 whitespace-nowrap font-semibold text-ink">
              {readOnly ? '采分点得分' : '采分点自评小计'}
            </span>
            <span className="shrink-0 whitespace-nowrap tabular-nums font-semibold text-accent">
              {formatScore(result.rawScore)} / {formatScore(result.maxScore)} 分
            </span>
          </div>

          {draftText !== undefined ? (
            <button
              type="button"
              aria-expanded={draftOpen}
              onClick={() => setDraftOpen((v) => !v)}
              className={`lm-press inline-flex min-h-[36px] shrink-0 items-center gap-1 whitespace-nowrap rounded-ctl border px-2.5 text-[11.5px] font-medium transition-colors duration-[180ms] ${
                draftOpen
                  ? 'border-accent/50 bg-accent-soft text-ink'
                  : 'border-line bg-card text-ink-2 hover:bg-surface-2'
              }`}
            >
              <span>我的草稿</span>
              {trimmedDraft ? (
                <span className="tabular-nums text-[10.5px] text-muted">
                  ({trimmedDraft.length}字)
                </span>
              ) : null}
              <span aria-hidden="true" className="text-[10px] text-muted">
                {draftOpen ? '▲' : '▼'}
              </span>
            </button>
          ) : null}
        </div>

        <DimensionScoreBars dimensions={result.dimensions} />

        {draftText !== undefined && draftOpen ? (
          <div
            data-testid="rubric-draft-preview"
            className="lm-rise mt-2.5 max-h-40 overflow-y-auto overscroll-contain rounded-ctl border border-line bg-surface p-2.5 text-xs leading-relaxed text-ink"
          >
            {trimmedDraft ? (
              <p className="lm-prose whitespace-pre-wrap">{trimmedDraft}</p>
            ) : (
              <p className="text-muted">尚未填写作答草稿，可点底栏「改草稿」补充。</p>
            )}
          </div>
        ) : null}
      </div>

      {RUBRIC_DIMENSION_ORDER.map((dim) => {
        const dimPoints = rubric.points.filter((p) => p.dimension === dim);
        if (dimPoints.length === 0) return null;
        return (
          <section key={dim} className="space-y-2.5">
            <h2 className="whitespace-nowrap border-b border-line pb-1 text-xs font-semibold text-ink-2">
              {rubricDimensionLabel[dim]}
            </h2>
            <ul className="space-y-2.5">
              {dimPoints.map((point) => {
                const current = verdictMap.get(point.id);
                const hit: RubricHit = current?.hit ?? 'miss';
                const overridden = current?.disputedOverride ?? false;
                const isEvaluated = evaluatedIds ? evaluatedIds.has(point.id) || overridden : true;
                const hint = hintMap.get(point.id);
                const activeDoctrine =
                  overridden && selectedDoctrineByPoint[point.id]
                    ? selectedDoctrineByPoint[point.id]!
                    : point.disputed
                      ? extractMainstreamDoctrine(point.disputed.note)
                      : '';

                return (
                  <li
                    key={point.id}
                    className="rounded-ctl border border-line bg-surface px-3.5 py-3 text-xs"
                  >
                    {/* 上半区：采分点描述占满 100% 宽度 */}
                    <div className="w-full space-y-1.5">
                      <p className="lm-prose w-full text-[13.5px] leading-relaxed text-ink">
                        {point.label}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="whitespace-nowrap tabular-nums text-[11.5px] text-muted">
                          {formatScore(isEvaluated ? (current?.score ?? 0) : 0)} /{' '}
                          {formatScore(point.maxScore)} 分
                        </span>
                        {!isEvaluated ? (
                          <Badge tone="neutral">待评</Badge>
                        ) : null}
                        {overridden ? (
                          <Badge tone="warn">已按争议口径改判</Badge>
                        ) : null}
                      </div>
                    </div>

                    {/* 下半区：独立一行右对齐 [命中] [半对] [未中] 按钮组 */}
                    <div
                      className="mt-2.5 flex items-center justify-end gap-1.5 border-t border-line/60 pt-2.5"
                      role="group"
                      aria-label="自评档位"
                    >
                      {(['hit', 'partial', 'miss'] as const).map((h) => {
                        const isSelected = isEvaluated && hit === h;
                        return (
                          <button
                            key={h}
                            type="button"
                            disabled={!editable}
                            aria-pressed={isSelected}
                            onClick={() => setHit(point, h)}
                            className={`lm-press inline-flex min-h-[40px] min-w-[60px] shrink-0 items-center justify-center whitespace-nowrap rounded-ctl border px-3 text-xs transition-colors duration-[180ms] disabled:cursor-default ${
                              isSelected
                                ? HIT_ACTIVE_CLASS[h]
                                : 'border-line bg-card text-muted enabled:hover:border-line-strong enabled:hover:text-ink'
                            }`}
                          >
                            {HIT_LABELS[h]}
                          </button>
                        );
                      })}
                    </div>

                    {/* 失分原因：仅在显式选定「半对」或「未中」时展开，初始待评态保持干净 */}
                    {isEvaluated && (hit === 'partial' || hit === 'miss') && point.maxScore > 0 ? (
                      <p className="lm-rise mt-2.5 rounded-ctl border border-bad/25 bg-bad-soft/60 px-2.5 py-2 leading-relaxed text-ink-2">
                        <span className="whitespace-nowrap font-semibold text-bad">失分原因：</span>
                        {point.lossReason}
                      </p>
                    ) : null}

                    {/* 学说争议卡：顶部明示当前计分口径，改判选项改为纵向全宽条目 + 底部独立按钮 */}
                    {hint ? (
                      <div className="mt-2.5 space-y-2 rounded-ctl border border-warn/40 bg-warn-soft/55 p-3 leading-relaxed text-ink-2">
                        <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-warn/25 pb-1.5">
                          <span className="whitespace-nowrap font-semibold text-warn">
                            存在学说争议
                          </span>
                          <span className="whitespace-nowrap rounded bg-surface/90 px-2 py-0.5 text-[11px] font-medium text-ink">
                            当前计分口径：{activeDoctrine}
                          </span>
                        </div>
                        <p className="text-[12px] text-muted">{hint.note}</p>
                        <ul className="space-y-2">
                          {hint.alternatives.map((alt, i) => (
                            <li
                              key={i}
                              className="space-y-2 rounded-ctl border border-line bg-surface p-2.5"
                            >
                              <p className="lm-prose w-full text-[12.5px] leading-relaxed text-ink">
                                {alt.label}
                                <span className="ml-1 whitespace-nowrap font-medium text-muted">
                                  （{CREDIT_LABELS[alt.credit]}）
                                </span>
                              </p>
                              {editable ? (
                                <button
                                  type="button"
                                  onClick={() => overrideDispute(point, alt.credit, alt.label)}
                                  className="lm-press inline-flex min-h-[40px] w-full items-center justify-center whitespace-nowrap rounded-ctl border border-accent/45 bg-accent-soft px-3 text-xs font-semibold text-ink transition-colors duration-[180ms] hover:border-accent"
                                >
                                  切换至此口径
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
