import { useState } from 'react';

import { DISPUTE_TYPES, DISPUTE_TYPE_LABELS, type DisputeType } from '@shared/constants';

interface DisputeButtonProps {
  disputed: boolean;
  busy?: boolean;
  size?: 'sm' | 'md';
  labelMark?: string;
  labelClear?: string;
  onMark: (type: DisputeType) => void;
  onClear: () => void;
}

/**
 * 轻量「标争议」交互控件：未标记时展开三类选项（旧法过时 / 学说争议 / 题干答案存疑），
 * 已标记时一键取消。不套弹窗、不嵌套卡片。
 */
export function DisputeButton({
  disputed,
  busy = false,
  size = 'sm',
  labelMark = '标争议',
  labelClear = '取消争议',
  onMark,
  onClear,
}: DisputeButtonProps) {
  const [picking, setPicking] = useState(false);

  const btnClass =
    size === 'sm'
      ? 'inline-flex h-10 items-center rounded-ctl border px-2.5 text-[11px] font-medium transition-colors disabled:opacity-45'
      : 'rounded-lg border px-4 py-2 text-sm font-medium transition-colors disabled:opacity-40';

  if (disputed) {
    return (
      <button
        type="button"
        disabled={busy}
        aria-pressed={true}
        onClick={() => {
          setPicking(false);
          onClear();
        }}
        className={`${btnClass} border-bad/40 bg-bad/10 text-bad`}
      >
        {labelClear}
      </button>
    );
  }

  if (!picking) {
    return (
      <button
        type="button"
        disabled={busy}
        aria-pressed={false}
        onClick={() => setPicking(true)}
        className={`${btnClass} border-line text-muted hover:bg-surface-2 hover:text-ink`}
      >
        {labelMark}
      </button>
    );
  }

  return (
    <div className="inline-flex flex-wrap items-center gap-1" role="group" aria-label="选择争议类型">
      {DISPUTE_TYPES.map((type) => {
        const toneClass =
          type === 'legacy_law'
            ? 'border-warn/40 bg-warn-soft text-warn hover:border-warn'
            : 'border-bad/40 bg-bad-soft text-bad hover:border-bad';
        return (
          <button
            key={type}
            type="button"
            disabled={busy}
            onClick={() => {
              setPicking(false);
              onMark(type);
            }}
            className={`inline-flex items-center rounded border px-2 py-1 text-[11px] font-medium transition-colors disabled:opacity-45 ${toneClass}`}
          >
            {DISPUTE_TYPE_LABELS[type]}
          </button>
        );
      })}
      <button
        type="button"
        disabled={busy}
        onClick={() => setPicking(false)}
        className="px-1.5 py-1 text-[11px] text-muted hover:text-ink"
      >
        取消
      </button>
    </div>
  );
}
