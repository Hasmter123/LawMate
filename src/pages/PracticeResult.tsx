import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import { Badge } from '@/components/Badge';
import { PageHeader } from '@/components/PageHeader';
import { btn } from '@/components/ui';
import { percent } from '@/lib/format';
import { summarize } from '@/domain/scoring';
import { getSessionDetail } from '@/useCases/practice';

const VERDICT_LABEL: Record<
  string,
  { label: string; tone: 'good' | 'bad' | 'warn' | 'neutral' }
> = {
  correct: { label: '正确', tone: 'good' },
  partial: { label: '部分', tone: 'warn' },
  wrong: { label: '错误', tone: 'bad' },
  unanswered: { label: '未答', tone: 'neutral' },
  invalid: { label: '题目异常', tone: 'bad' },
};

/** 环形正确率。分段按 正确/部分/错误 的总和归一，避免"未答"把环画空。 */
function Ring({ correct, partial, wrong }: { correct: number; partial: number; wrong: number }) {
  const sum = correct + partial + wrong;
  const total = Math.max(1, sum);
  const R = 42;
  const C = 2 * Math.PI * R;
  const len = (n: number) => (n / total) * C;
  const pct = sum === 0 ? 0 : Math.round((correct / total) * 100);

  const segs = [
    { n: correct, color: 'currentColor', cls: 'text-good' },
    { n: partial, color: 'currentColor', cls: 'text-warn' },
    { n: wrong, color: 'currentColor', cls: 'text-bad' },
  ];
  let offset = 0;

  return (
    <div className="relative h-28 w-28 shrink-0">
      <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
        <circle
          cx="50"
          cy="50"
          r={R}
          fill="none"
          stroke="currentColor"
          strokeWidth="10"
          className="text-surface-2"
        />
        {segs.map((s, i) => {
          const dash = len(s.n);
          const el = (
            <circle
              key={i}
              cx="50"
              cy="50"
              r={R}
              fill="none"
              stroke={s.color}
              strokeWidth="10"
              strokeDasharray={`${dash} ${C - dash}`}
              strokeDashoffset={-offset}
              strokeLinecap="butt"
              className={s.cls}
            />
          );
          offset += dash;
          return el;
        })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-xl font-semibold tabular-nums">{pct}%</span>
        <span className="text-[10px] text-muted">正确率</span>
      </div>
    </div>
  );
}

export default function PracticeResult() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const [onlyWrong, setOnlyWrong] = useState(false);

  const detail = useLiveQuery(
    () => (sessionId ? getSessionDetail(sessionId) : Promise.resolve(null)),
    [sessionId],
  );

  if (!sessionId) return null;
  if (detail === undefined) return <p className="p-6 text-sm text-muted">加载中…</p>;
  if (detail === null) {
    return (
      <div className="mx-auto max-w-2xl p-6">
        <p className="text-sm text-bad">会话不存在：{sessionId}</p>
        <Link to="/practice" className="mt-4 inline-block text-sm text-accent hover:underline">
          ← 返回练习
        </Link>
      </div>
    );
  }

  const summary = summarize(
    detail.attempts.map((a) => ({ verdict: a.verdict, scoreAwarded: a.scoreAwarded })),
  );
  const attemptByQuestion = new Map(detail.attempts.map((a) => [a.questionId, a]));
  const unansweredCount = detail.session.questionIds.length - detail.attempts.length;

  const isWrong = (v: string) => v === 'wrong' || v === 'partial' || v === 'invalid';

  const rows = detail.questions
    .map((q, i) => {
      const a = attemptByQuestion.get(q.id);
      return { q, i, a, verdict: a?.verdict ?? 'unanswered' };
    })
    .filter((r) => (onlyWrong ? isWrong(r.verdict) : true));

  const wrongCount = detail.questions.filter((q) => {
    const a = attemptByQuestion.get(q.id);
    return isWrong(a?.verdict ?? 'unanswered');
  }).length;

  return (
    <section className="mx-auto max-w-3xl">
      <PageHeader
        title={
          summary.total === 0
            ? '这组题没有作答记录'
            : summary.correct === summary.total &&
                summary.total === detail.session.questionIds.length
              ? '全对'
              : `正确率 ${percent(summary.accuracy)}`
        }
        description="一组练习的结果。答错的题已经进错题目录，可以单独重练。"
      />

      <div className="flex flex-col items-start gap-4 rounded-card border border-line p-4 sm:flex-row sm:items-center sm:gap-5">
        <Ring correct={summary.correct} partial={summary.partial} wrong={summary.wrong} />
        <div className="w-full min-w-0 flex-1">
          <div className="grid max-w-sm grid-cols-2 gap-x-6 gap-y-2 text-sm">
            <p className="flex items-baseline justify-between gap-2">
              <span className="text-muted">正确</span>
              <span className="font-medium tabular-nums text-good">{summary.correct}</span>
            </p>
            <p className="flex items-baseline justify-between gap-2">
              <span className="text-muted">错误</span>
              <span className="font-medium tabular-nums text-bad">{summary.wrong}</span>
            </p>
            <p className="flex items-baseline justify-between gap-2">
              <span className="text-muted">部分</span>
              <span className="font-medium tabular-nums">{summary.partial}</span>
            </p>
            <p className="flex items-baseline justify-between gap-2">
              <span className="text-muted">未答</span>
              <span className="font-medium tabular-nums">
                {summary.unanswered + unansweredCount}
              </span>
            </p>
          </div>
          <p className="mt-2 text-[11px] text-muted">
            共 {detail.session.questionIds.length} 题 · 已答 {summary.total} 题 · 未答不计入正确率分母
          </p>
        </div>
      </div>

      {summary.invalid > 0 ? (
        <p className="mt-3 rounded-lg border border-bad/40 px-3 py-2 text-xs text-bad">
          有 {summary.invalid} 题被判为「题目数据异常」，未计入正确率。请到题库修正答案或选项。
        </p>
      ) : null}

      <div className="mt-5 mb-2 flex items-center justify-between">
        <h2 className="text-sm font-medium">逐题明细</h2>
        <div className="flex rounded-lg border border-line p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setOnlyWrong(false)}
            className={`rounded-md px-2.5 py-1 ${onlyWrong ? 'text-muted' : 'bg-surface-2 font-medium'}`}
          >
            全部 {detail.questions.length}
          </button>
          <button
            type="button"
            onClick={() => setOnlyWrong(true)}
            className={`rounded-md px-2.5 py-1 ${onlyWrong ? 'bg-surface-2 font-medium' : 'text-muted'}`}
          >
            错题 {wrongCount}
          </button>
        </div>
      </div>

      <ul className="divide-y divide-line rounded-xl border border-line">
        {rows.map(({ q, i, a, verdict }) => {
          const v = VERDICT_LABEL[verdict]!;
          return (
            <li key={q.id} className="px-4 py-3">
              <div className="flex items-start gap-3">
                <span className="mt-0.5 w-6 shrink-0 text-xs text-muted tabular-nums">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <Link to={`/bank/q/${q.id}`} className="line-clamp-2 block text-sm hover:text-accent">
                    {q.stem}
                  </Link>
                  <p className="mt-1 text-[11px] text-muted">
                    你的答案 {a && a.selectedKeys.length > 0 ? a.selectedKeys.join('') : '—'} · 正确答案{' '}
                    {q.answerKeys.join('')}
                  </p>
                </div>
                <Badge tone={v.tone}>{v.label}</Badge>
              </div>
            </li>
          );
        })}
        {rows.length === 0 ? (
          <li className="px-4 py-6 text-center text-sm text-muted">
            这一组没有错题，保持住。
          </li>
        ) : null}
      </ul>

      <div className="mt-6 flex flex-wrap items-center gap-2">
        <Link to="/practice" className={btn.primary}>
          再练一组
        </Link>
        <Link to="/bank" className={btn.outline}>
          回题库
        </Link>
      </div>
    </section>
  );
}
