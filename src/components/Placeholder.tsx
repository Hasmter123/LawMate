/**
 * 骨架页占位组件。
 *
 * 用途：阶段 0 只交付导航与数据层，各业务页先占位。
 * 硬规则：占位页必须显著标注"尚未实现"，不得用静态界面冒充已完成功能。
 */
export interface PlaceholderProps {
  title: string;
  phase: string;
  tasks: string[];
  note?: string;
}

export function Placeholder({ title, phase, tasks, note }: PlaceholderProps) {
  return (
    <section className="mx-auto max-w-3xl">
      <header className="mb-6">
        <p className="text-xs tracking-widest text-accent uppercase">{phase}</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">{title}</h1>
      </header>

      <div className="rounded-xl border border-dashed border-line bg-surface-2/60 p-6">
        <p className="text-sm font-medium">骨架页 · 尚未实现</p>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          当前只完成路由、布局与数据层。以下任务完成后此页才会有真实功能：
        </p>
        <ul className="mt-3 space-y-1.5 text-sm text-muted">
          {tasks.map((t) => (
            <li key={t} className="flex gap-2">
              <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-accent" aria-hidden="true" />
              <span>{t}</span>
            </li>
          ))}
        </ul>
        {note ? <p className="mt-4 border-t border-line pt-3 text-xs text-muted">{note}</p> : null}
      </div>
    </section>
  );
}
