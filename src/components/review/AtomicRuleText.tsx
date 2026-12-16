/**
 * 原子化卡片背面安全渲染器：分点展示核心规范，并将 `【...】` 包裹的关键法条/术语加粗高亮。
 */
import { splitRuleHighlights } from '@/domain/atomicCard';

export function AtomicRuleText({ text }: { text: string }) {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return (
      <p className="text-[13px] leading-relaxed text-muted">
        暂无核心规范内容，可点击「查看关联原题」核对。
      </p>
    );
  }

  return (
    <div className="space-y-1.5 text-[13.5px] leading-relaxed text-ink">
      {lines.map((line, idx) => (
        <p key={`${idx}-${line.slice(0, 12)}`} className="lm-prose">
          {splitRuleHighlights(line).map((seg, sIdx) =>
            seg.strong ? (
              <strong
                key={sIdx}
                className="rounded bg-accent-soft px-1 py-0.5 font-semibold text-accent"
              >
                {seg.text}
              </strong>
            ) : (
              <span key={sIdx}>{seg.text}</span>
            ),
          )}
        </p>
      ))}
    </div>
  );
}
