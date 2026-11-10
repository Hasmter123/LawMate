/**
 * 共享的样式片段：按钮、输入控件在六个页面里重复，写成常量而不是再造一层组件，
 * 免得为了两行类名多一层 props 传递。
 */
export const btn = {
  primary:
    'inline-flex items-center justify-center gap-1.5 rounded-ctl bg-accent px-4 py-2 text-sm font-medium text-on-accent transition-colors hover:bg-accent-hover disabled:pointer-events-none disabled:opacity-45',
  outline:
    'inline-flex items-center justify-center gap-1.5 rounded-ctl border border-line bg-surface px-4 py-2 text-sm font-medium text-ink transition-colors hover:border-line-strong hover:bg-surface-2 disabled:pointer-events-none disabled:opacity-45',
  quiet:
    'inline-flex items-center justify-center gap-1.5 rounded-ctl px-2.5 py-1.5 text-sm text-muted transition-colors hover:bg-surface-2 hover:text-ink disabled:pointer-events-none disabled:opacity-45',
} as const;

export const field =
  'h-9 rounded-ctl border border-line bg-surface px-3 text-sm text-ink transition-colors hover:border-line-strong';

/** 页面内的小节标题（h2 一档），与 PageHeader 的 h1 拉开层级。 */
export const sectionTitle = 'text-sm font-medium text-ink-2';
