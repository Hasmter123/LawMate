import { useLiveQuery } from 'dexie-react-hooks';
import { Link, useParams } from 'react-router-dom';

import { Badge } from '@/components/Badge';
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

export default function PracticeResult() {
  const { sessionId } = useParams<{ sessionId: string }>();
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
  const unanswered = detail.session.questionIds.length - detail.attempts.length;

  return (
    <section className="mx-auto max-w-3xl">
      <header className="mb-6">
        <p className="text-xs tracking-widest text-accent uppercase">成绩单</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">
          {summary.total === 0 ? '这组题没有作答记录' : `正确率 ${percent(summary.accuracy)}`}
        </h1>
        <p className="mt-1 text-xs text-muted">
          口径：{detail.session.scoringPolicy} · 共 {detail.session.questionIds.length} 题，已答{' '}
          {summary.total} 题 · 未答不计入正确率分母
        </p>
      </header>

      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {[
          ['正确', summary.correct],
          ['部分', summary.partial],
          ['错误', summary.wrong],
          ['未答', summary.unanswered + unanswered],
        ].map(([label, value]) => (
          <div key={String(label)} className="rounded-xl border border-line px-3 py-2.5">
            <p className="text-xs text-muted">{label}</p>
            <p className="text-xl tabular-nums">{value}</p>
          </div>
        ))}
      </div>

      {summary.invalid > 0 ? (
        <p className="mt-3 rounded-lg border border-bad/40 px-3 py-2 text-xs text-bad">
          有 {summary.invalid} 题被判为「题目数据异常」，未计入正确率。请到题库修正答案或选项。
        </p>
      ) : null}

      <ul className="mt-6 divide-y divide-line rounded-xl border border-line">
        {detail.questions.map((q, i) => {
          const a = attemptByQuestion.get(q.id);
          const v = a ? VERDICT_LABEL[a.verdict]! : VERDICT_LABEL.unanswered!;
          return (
            <li key={q.id} className="px-4 py-3">
              <div className="flex items-start gap-3">
                <span className="mt-0.5 w-6 shrink-0 text-xs text-muted tabular-nums">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <Link
                    to={`/bank/q/${q.id}`}
                    className="line-clamp-2 block text-sm hover:text-accent"
                  >
                    {q.stem}
                  </Link>
                  <p className="mt-1 text-[11px] text-muted">
                    你的答案 {a && a.selectedKeys.length > 0 ? a.selectedKeys.join('') : '—'} ·
                    正确答案 {q.answerKeys.join('')}
                  </p>
                </div>
                <Badge tone={v.tone}>{v.label}</Badge>
              </div>
            </li>
          );
        })}
      </ul>

      <div className="mt-6 flex flex-wrap gap-3 text-sm">
        <Link to="/practice" className="rounded-lg bg-accent px-4 py-2 font-medium text-white">
          再练一组
        </Link>
        <Link to="/bank" className="rounded-lg border border-line px-4 py-2">
          回题库
        </Link>
      </div>
    </section>
  );
}
