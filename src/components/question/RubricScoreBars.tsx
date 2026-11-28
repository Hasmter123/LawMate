import type { RubricDimensionScore } from '@/domain/rubric';
import { formatScore } from '@/lib/score';
import { rubricDimensionLabel } from '@/schemas';

/**
 * 三段论得分条：一行一段（结论 / 依据 / 分析），数字等宽对齐。
 * 只用语义 token，不套卡片；供自评面板与结果页共用，保证两处口径一致。
 */
export function DimensionScoreBars({ dimensions }: { dimensions: RubricDimensionScore[] }) {
  return (
    <div className="space-y-1.5">
      {dimensions.map((dim) => {
        const ratio = dim.max > 0 ? Math.min(1, dim.awarded / dim.max) : 0;
        return (
          <div
            key={dim.dimension}
            className="grid grid-cols-[7.5rem_1fr_auto] items-center gap-3 text-xs"
            data-testid={`dim-row-${dim.dimension}`}
          >
            <span className="whitespace-nowrap text-ink-2">{rubricDimensionLabel[dim.dimension]}</span>
            <div className="h-1.5 overflow-hidden rounded-full bg-surface-3">
              <div
                className="h-full rounded-full bg-accent transition-[width] duration-150"
                style={{ width: `${Math.round(ratio * 100)}%` }}
              />
            </div>
            <span className="min-w-[4.5rem] whitespace-nowrap text-right tabular-nums text-ink">
              {formatScore(dim.awarded)} / {formatScore(dim.max)} 分
            </span>
          </div>
        );
      })}
    </div>
  );
}
