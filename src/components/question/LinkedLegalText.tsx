/**
 * 带法条智能直查链接的文本渲染器。
 * 识别文本中的《XX法》第N条，渲染为可点击绛红下划线胶囊；点击后回调给外层打开 StatuteDrawer。
 */
import { parseLegalTextSegments, type StatuteRefTarget } from '@/domain/statuteRef';

export function LinkedLegalText({
  text,
  onOpenStatute,
}: {
  text: string;
  onOpenStatute?: (target: StatuteRefTarget) => void;
}) {
  if (!onOpenStatute) return <>{text}</>;
  const segments = parseLegalTextSegments(text);
  if (segments.every((s) => s.kind === 'text')) return <>{text}</>;

  return (
    <>
      {segments.map((seg, idx) =>
        seg.kind === 'text' ? (
          <span key={idx}>{seg.text}</span>
        ) : (
          <button
            key={`${idx}-${seg.text}`}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenStatute(seg.target);
            }}
            title={`直查 ${seg.text}`}
            className="inline rounded px-0.5 font-medium text-accent underline decoration-accent/45 underline-offset-2 transition-colors hover:bg-accent-soft"
          >
            {seg.text}
          </button>
        ),
      )}
    </>
  );
}
