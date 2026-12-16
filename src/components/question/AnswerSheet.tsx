/**
 * 答题卡：题号导航。
 *
 * 主流刷题 App 的标配——一眼看到"哪些做了、哪些错了、跳到哪题"。
 * 用弹层实现，手机上就是底部抽屉的观感，桌面上是居中面板，一套代码两种屏幕。
 */
import type { AttemptVerdict } from '@/schemas';

export interface AnswerSheetItem {
  index: number;
  verdict: AttemptVerdict | null;
}

function cellClass(item: AnswerSheetItem, isCurrent: boolean): string {
  const base =
    'relative flex aspect-square items-center justify-center rounded-ctl border text-sm tabular-nums transition-colors';
  const current = isCurrent ? ' ring-2 ring-accent ring-offset-1 ring-offset-surface' : '';
  if (item.verdict === 'correct') {
    return `${base} border-good/50 bg-good/10 text-good font-medium${current}`;
  }
  if (item.verdict === 'wrong' || item.verdict === 'invalid') {
    return `${base} border-bad/50 bg-bad/10 text-bad font-medium${current}`;
  }
  if (item.verdict === 'partial') {
    return `${base} border-warn/50 bg-warn/10 text-warn font-medium${current}`;
  }
  if (item.verdict === 'unanswered') {
    return `${base} border-line bg-surface-2 text-muted${current}`;
  }
  return `${base} border-line text-muted hover:bg-surface-2${current}`;
}

export function AnswerSheetGrid({
  items,
  currentIndex,
  onJump,
  columnsClass = 'grid-cols-6',
}: {
  items: AnswerSheetItem[];
  currentIndex: number;
  onJump: (index: number) => void;
  columnsClass?: string;
}) {
  return (
    <div className={`grid ${columnsClass} gap-2`}>
      {items.map((item) => (
        <button
          key={item.index}
          type="button"
          onClick={() => onJump(item.index)}
          className={cellClass(item, item.index === currentIndex)}
          aria-label={`第 ${item.index + 1} 题${item.verdict ? '，已作答' : '，未作答'}`}
        >
          {item.index + 1}
        </button>
      ))}
    </div>
  );
}

export function AnswerSheetLegend() {
  return (
    <div className="flex flex-wrap gap-3 text-[11px] text-muted">
      <span className="flex items-center gap-1">
        <span className="h-2.5 w-2.5 rounded-sm border border-good/50 bg-good/10" />
        正确
      </span>
      <span className="flex items-center gap-1">
        <span className="h-2.5 w-2.5 rounded-sm border border-bad/50 bg-bad/10" />
        错误
      </span>
      <span className="flex items-center gap-1">
        <span className="h-2.5 w-2.5 rounded-sm border border-amber-500/50 bg-amber-500/10" />
        部分
      </span>
      <span className="flex items-center gap-1">
        <span className="h-2.5 w-2.5 rounded-sm border border-line bg-surface-2" />
        未答
      </span>
    </div>
  );
}

export function AnswerSheet({
  open,
  items,
  currentIndex,
  answered,
  onJump,
  onClose,
}: {
  open: boolean;
  items: AnswerSheetItem[];
  currentIndex: number;
  answered: number;
  onJump: (index: number) => void;
  onClose: () => void;
}) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-30 flex items-end justify-center bg-black/40 p-0 md:items-center md:p-6">
      <div
        className="lm-sheet w-full max-w-md rounded-t-card border border-line bg-surface p-4 shadow-pop md:rounded-card"
        role="dialog"
        aria-label="答题卡"
      >
        <div className="mb-3 flex items-center justify-between">
          <div>
            <p className="text-sm font-medium text-ink">答题卡</p>
            <p className="mt-0.5 text-xs text-muted tabular-nums">
              共 {items.length} 题 · 已答 {answered}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-ctl border border-line px-2.5 py-1 text-xs text-muted transition-colors hover:bg-surface-2 hover:text-ink"
          >
            关闭
          </button>
        </div>

        <div className="max-h-[55vh] overflow-y-auto pb-1">
          <AnswerSheetGrid
            items={items}
            currentIndex={currentIndex}
            onJump={(idx) => {
              onJump(idx);
              onClose();
            }}
          />
        </div>

        <div className="mt-3 border-t border-line pt-3">
          <AnswerSheetLegend />
        </div>
      </div>
    </div>
  );
}
