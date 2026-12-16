/**
 * 法学富文本渲染器：
 * 1. 自动识别《XX法》第N条，渲染为可点击的法条直查链接；
 * 2. 可选开启「人物标色」，为案情中的「甲、乙、丙、丁」渲染与法研宣纸色系和谐的轻量胶囊底纹。
 */
import { parseLegalTextSegments, type StatuteRefTarget } from '@/domain/statuteRef';
import { splitActorSegments, type ActorKey } from '@/domain/stemFormat';

const ACTOR_STYLES: Record<ActorKey, string> = {
  甲: 'bg-subj-civil-soft text-subj-civil border-subj-civil/20',
  乙: 'bg-subj-criminal-soft text-subj-criminal border-subj-criminal/20',
  丙: 'bg-subj-admin-soft text-subj-admin border-subj-admin/20',
  丁: 'bg-warn-soft text-warn border-warn/20',
};

function renderWithActors(text: string, highlightActors: boolean, keyPrefix: string) {
  if (!highlightActors) return <span key={keyPrefix}>{text}</span>;
  const parts = splitActorSegments(text);
  if (parts.every((p) => p.kind === 'text')) return <span key={keyPrefix}>{text}</span>;
  return (
    <span key={keyPrefix}>
      {parts.map((part, idx) =>
        part.kind === 'text' ? (
          <span key={idx}>{part.text}</span>
        ) : (
          <span
            key={`${idx}-${part.text}`}
            className={`mx-[1px] inline-block rounded border px-1 py-0 text-[0.94em] leading-[1.35] font-medium ${ACTOR_STYLES[part.actor]}`}
          >
            {part.text}
          </span>
        ),
      )}
    </span>
  );
}

export function LinkedLegalText({
  text,
  onOpenStatute,
  highlightActors = false,
}: {
  text: string;
  onOpenStatute?: (target: StatuteRefTarget) => void;
  highlightActors?: boolean;
}) {
  if (!text) return null;
  const segments = onOpenStatute
    ? parseLegalTextSegments(text)
    : [{ kind: 'text' as const, text }];

  return (
    <>
      {segments.map((seg, idx) =>
        seg.kind === 'text' ? (
          renderWithActors(seg.text, highlightActors, `t-${idx}`)
        ) : (
          <button
            key={`s-${idx}-${seg.text}`}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenStatute?.(seg.target);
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
