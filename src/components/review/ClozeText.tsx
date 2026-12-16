/**
 * 法定期间 / 易混数字遮字挖空（Cloze）渲染组件。
 *
 * - 未揭晓时：`{{...}}` 渲染为醒目的可点击交互胶囊 `[ 遮挡期间 ]`；
 * - 单个胶囊点击或全局揭晓时：胶囊通过 `.lm-cloze-flip` 平滑翻转为高亮正解文本；
 * - 另提供 `ContrastNoteBox` 用于背面易混对比栏展示。
 */
import { useMemo } from 'react';

import { parseClozeSegments } from '@/domain/cloze';

export function ClozeText({
  text,
  revealed,
  revealedBlanks,
  onRevealBlank,
  className = '',
}: {
  text: string;
  /** 是否全部揭晓（例如点击「揭晓答案」或翻至背面） */
  revealed: boolean;
  /** 单独已点击揭晓的空位下标集合 */
  revealedBlanks?: readonly number[];
  /** 点击某个未揭晓胶囊的回调 */
  onRevealBlank?: (blankIndex: number, totalBlanks: number) => void;
  className?: string;
}) {
  const segments = useMemo(() => parseClozeSegments(text), [text]);
  const totalBlanks = useMemo(
    () => segments.filter((s) => s.kind === 'blank').length,
    [segments],
  );

  return (
    <p
      className={`lm-prose text-center text-[16px] leading-[1.9] font-medium whitespace-pre-wrap text-ink ${className}`}
    >
      {segments.map((seg, idx) => {
        if (seg.kind === 'text') {
          return <span key={`t-${idx}`}>{seg.text}</span>;
        }
        const isShown = revealed || (revealedBlanks?.includes(seg.index) ?? false);
        if (isShown) {
          return (
            <span
              key={`b-open-${seg.index}`}
              data-cloze-state="revealed"
              className="lm-cloze-flip mx-1 inline-flex items-center rounded-full border border-accent/45 bg-accent-soft px-2.5 py-[1px] align-baseline text-[0.95em] font-bold text-accent shadow-2xs"
            >
              {seg.answer}
            </span>
          );
        }
        return (
          <button
            key={`b-mask-${seg.index}`}
            type="button"
            data-cloze-state="masked"
            aria-label={`揭晓第 ${seg.index + 1} 处遮挡期间`}
            onClick={(e) => {
              e.stopPropagation();
              onRevealBlank?.(seg.index, totalBlanks);
            }}
            className="lm-press lm-cloze-reveal mx-1 inline-flex items-center rounded-full border border-dashed border-accent/70 bg-accent/12 px-2.5 py-[1px] align-baseline text-[0.88em] font-semibold text-accent hover:bg-accent/20"
          >
            [ 遮挡期间 ]
          </button>
        );
      })}
    </p>
  );
}

export function ContrastNoteBox({ note }: { note: string }) {
  if (!note.trim()) return null;
  return (
    <div
      data-testid="cloze-contrast-note"
      className="rounded-ctl border border-accent/30 bg-accent-soft/65 px-3 py-2.5 text-[12.5px] leading-relaxed text-ink"
    >
      <div className="mb-1 flex items-center gap-1.5">
        <span className="inline-flex items-center rounded bg-accent px-1.5 py-[1px] text-[10.5px] font-semibold text-on-accent">
          易混对比
        </span>
        <span className="text-[11px] text-muted">高频混淆期间对照</span>
      </div>
      <p className="lm-prose whitespace-pre-wrap text-ink-2">{note}</p>
    </div>
  );
}
