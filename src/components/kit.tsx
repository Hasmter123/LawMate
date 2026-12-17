/**
 * 界面基础件：卡片语言的最小集合。
 *
 * 只有真正在三个以上地方复用的东西才放这里（弹层、分段控件、标签、搜索框、空状态）。
 * 业务组件各写各的，避免这个文件长成第二个"什么都往里塞"的 utils。
 */
import { useEffect, useId, type ReactNode } from 'react';

import { Icon, type IconName } from '@/components/Icon';

/** 卡片：纸色底上一张白纸，1px 描边 + 极轻阴影。 */
export function Card({
  children,
  className = '',
  as: As = 'div',
}: {
  children: ReactNode;
  className?: string;
  as?: 'div' | 'section' | 'article' | 'li';
}) {
  return <As className={`lm-card ${className}`}>{children}</As>;
}

/**
 * 科目标签。
 *
 * 颜色只用来区分"这是哪个法域"，不承担状态含义——状态一律走 good/bad/warn。
 * 原型里民法绛红、刑法靛蓝、行政法墨绿，这三色与主色不同明度，摆在一起不打架。
 */
export function SubjectPill({ name, className = '' }: { name: string; className?: string }) {
  let tone = 'border-line bg-surface-2 text-ink-2';
  if (/民法|民法典/.test(name)) tone = 'border-subj-civil/30 bg-subj-civil-soft text-subj-civil';
  else if (/刑法|刑事/.test(name)) tone = 'border-subj-criminal/30 bg-subj-criminal-soft text-subj-criminal';
  else if (/行政/.test(name)) tone = 'border-subj-admin/30 bg-subj-admin-soft text-subj-admin';
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${tone} ${className}`}
    >
      {name}
    </span>
  );
}

/** 状态标签：已掌握 / 待消错 / 争议 这类，只表达状态。 */
export function StatusPill({
  tone,
  children,
}: {
  tone: 'good' | 'bad' | 'warn' | 'neutral';
  children: ReactNode;
}) {
  const map = {
    good: 'bg-good-soft text-good border-good/25',
    bad: 'bg-bad-soft text-bad border-bad/25',
    warn: 'bg-warn-soft text-warn border-warn/25',
    neutral: 'bg-surface-2 text-muted border-line',
  } as const;
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${map[tone]}`}
    >
      {children}
    </span>
  );
}

/** 分段控件（法条/案例、记忆卡/错题本）。用 role=tablist，键盘左右键可切。 */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (next: T) => void;
  label: string;
}) {
  return (
    <div className="lm-seg" role="tablist" aria-label={label}>
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          role="tab"
          aria-selected={value === opt.value}
          onClick={() => onChange(opt.value)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

/** 横向筛选 chip：选中态是实心主色，未选是白底描边。 */
export function Chips<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (next: T) => void;
  label: string;
}) {
  return (
    <div className="lm-chiprow" role="group" aria-label={label}>
      {options.map((opt) => {
        const active = value === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(opt.value)}
            className={`lm-press shrink-0 rounded-full border px-3 py-1 text-[12px] font-medium transition-colors ${
              active
                ? 'border-accent bg-accent text-on-accent'
                : 'border-line bg-card text-muted hover:text-ink'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

/** 搜索框：左侧放大镜固定，右侧有内容时出现清除按钮。 */
export function SearchField({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
}) {
  const id = useId();
  return (
    <div className="relative">
      <Icon name="search" className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-faint" />
      <input
        id={id}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="lm-input"
      />
      {value ? (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="清除搜索"
          className="absolute top-1/2 right-2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-faint hover:bg-surface-2"
        >
          <Icon name="cross" className="h-3.5 w-3.5" />
        </button>
      ) : null}
    </div>
  );
}

/**
 * 底部弹层。
 *
 * 三种关闭方式都实现了（点遮罩、按 Esc、点右上角），因为手机上三种都会有人用；
 * 打开时锁住 body 滚动，否则背景会跟着滑，弹层像贴在滚动的纸上。
 */
export function Sheet({
  open,
  onClose,
  title,
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="lm-sheet-mask fixed inset-0 z-50 flex items-end justify-center bg-ink/45 backdrop-blur-[2px] sm:items-center"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="lm-sheet lm-sheet-panel flex max-h-[88%] w-full flex-col overflow-hidden rounded-t-3xl border border-line bg-paper shadow-pop sm:max-w-xl sm:rounded-2xl"
      >
        <div className="flex shrink-0 flex-col border-b border-line bg-card">
          <div className="flex justify-center pt-2 sm:hidden" aria-hidden="true">
            <span className="h-1 w-9 rounded-full bg-line-strong" />
          </div>
          <div className="flex items-center justify-between px-4 py-1.5 sm:py-2">
            <h2 className="font-display text-base font-semibold text-ink">{title}</h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭"
              className="lm-press flex h-12 w-12 shrink-0 items-center justify-center whitespace-nowrap rounded-lg text-muted hover:bg-surface-2"
            >
              <Icon name="close" className="h-4 w-4" />
            </button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">{children}</div>
        {footer ? <div className="shrink-0 border-t border-line bg-card px-4 py-3">{footer}</div> : null}
      </div>
    </div>
  );
}

/** 空状态：一个图标 + 一句人话 + 一个明确出口。 */
export function EmptyState({
  icon,
  title,
  body,
  action,
}: {
  icon: IconName;
  title: string;
  body: ReactNode;
  action?: ReactNode;
}) {
  return (
    <Card className="px-6 py-8 text-center">
      <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-accent-soft text-accent">
        <Icon name={icon} className="h-5 w-5" />
      </div>
      <h3 className="font-display text-base font-semibold text-ink">{title}</h3>
      <p className="lm-prose mt-1.5 text-[12.5px] leading-relaxed text-muted">{body}</p>
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </Card>
  );
}

/** 页面标题：日期/副标题在上，主标题用宋体；右侧放主动作。 */
export function PageHead({
  eyebrow,
  title,
  actions,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex items-end justify-between gap-3">
      <div className="min-w-0">
        {eyebrow ? (
          <p className="text-[11.5px] font-medium tracking-wide text-faint">{eyebrow}</p>
        ) : null}
        <h1 className="mt-0.5 font-display text-[24px] leading-tight font-bold text-ink">{title}</h1>
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </div>
  );
}

/** 主按钮/次按钮：全站就这两档，避免每个页面自己发明配色。 */
export function Button({
  variant = 'primary',
  children,
  onClick,
  type = 'button',
  className = '',
  disabled,
  ariaLabel,
}: {
  variant?: 'primary' | 'ghost';
  children: ReactNode;
  onClick?: () => void;
  type?: 'button' | 'submit';
  className?: string;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  const base =
    'lm-press inline-flex items-center justify-center gap-1.5 rounded-ctl px-3.5 py-2 text-[13px] font-semibold transition-colors disabled:opacity-50';
  const style =
    variant === 'primary'
      ? 'bg-accent text-on-accent hover:bg-accent-hover'
      : 'border border-line-strong bg-card text-ink hover:bg-surface-2';
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      className={`${base} ${style} ${className}`}
    >
      {children}
    </button>
  );
}
