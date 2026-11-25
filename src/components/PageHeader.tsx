import type { ReactNode } from 'react';

/**
 * 页面标题区：h1 + 一句说明 + 右侧动作。
 *
 * 统一这里的原因不是省代码，是让六个页面的标题基线、字号、说明行宽完全一致——
 * 之前每页各写一份，字号和上边距都在各自手里飘。
 */
export function PageHeader({
  title,
  description,
  actions,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-[-0.015em] text-balance text-ink">
          {title}
        </h1>
        {description ? (
          <p className="mt-1.5 max-w-full text-sm leading-relaxed text-muted lm-prose">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}
