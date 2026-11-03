import type { ReactNode } from 'react';

type Tone = 'neutral' | 'accent' | 'good' | 'bad' | 'warn';

const TONES: Record<Tone, string> = {
  neutral: 'border-line text-muted',
  accent: 'border-accent/40 bg-accent-soft text-accent',
  good: 'border-good/40 text-good',
  bad: 'border-bad/40 text-bad',
  warn: 'border-amber-500/40 text-amber-600 dark:text-amber-400',
};

export function Badge({
  children,
  tone = 'neutral',
  title,
}: {
  children: ReactNode;
  tone?: Tone;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] leading-none whitespace-nowrap ${TONES[tone]}`}
    >
      {children}
    </span>
  );
}
