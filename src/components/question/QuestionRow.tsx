import { Link } from 'react-router-dom';

import { DifficultyDots } from '@/components/question/DifficultyDots';
import { QuestionMeta } from '@/components/question/QuestionMeta';
import { CHAPTER_LABELS, QUESTION_TYPE_LABELS } from '@shared/constants';
import type { Question } from '@/schemas';

/**
 * 题库列表的一行。
 *
 * 宽松：标签行 + 两行题干 + 作答记录，一屏放得下 11 行左右；
 * 紧凑：一行到底，用来在 700 题里快速扫视定位——两种密度解决的是不同的任务，
 * 所以做成可切换，而不是替用户选一个。
 */
export function QuestionRow({
  question,
  index,
  compact = false,
}: {
  question: Question;
  /** 从 0 开始的序号，显示时补零成 01。 */
  index: number;
  compact?: boolean;
}) {
  const no = String(index + 1).padStart(2, '0');

  if (compact) {
    return (
      <li className="border-b border-line">
        <Link
          to={`/bank/q/${question.id}`}
          className="flex min-h-11 items-center gap-3 py-1.5 transition-colors hover:bg-surface-2/60"
        >
          <span className="lm-mono w-6 shrink-0 text-right text-[11.5px] text-muted/70">{no}</span>
          <span className="min-w-0 flex-1 truncate text-sm text-ink">{question.stem}</span>
          <span className="hidden shrink-0 items-center gap-1.5 text-[11px] text-muted sm:flex">
            <span className="lm-mono">{QUESTION_TYPE_LABELS[question.type]}</span>
            <DifficultyDots value={question.difficulty} />
          </span>
          <span className="lm-mono hidden shrink-0 text-[11px] text-muted/70 sm:block">
            作答 {question.stats.attempts}
          </span>
        </Link>
      </li>
    );
  }

  return (
    <li className="border-b border-line">
      <Link
        to={`/bank/q/${question.id}`}
        className="flex gap-4 py-4 transition-colors hover:bg-surface-2/60"
      >
        <span className="lm-mono w-6 shrink-0 pt-0.5 text-right text-[12px] text-muted/70">
          {no}
        </span>
        <div className="min-w-0 flex-1">
          <QuestionMeta question={question} />
          <p className="mt-1.5 line-clamp-2 text-sm leading-relaxed text-ink lm-prose">
            {question.stem}
          </p>
          <p className="lm-mono mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-muted">
            {question.chapterId ? (
              <span>{CHAPTER_LABELS[question.chapterId] ?? question.chapterId}</span>
            ) : null}
            <span>作答 {question.stats.attempts} 次</span>
            <span>正确 {question.stats.correct} 次</span>
          </p>
        </div>
      </Link>
    </li>
  );
}
