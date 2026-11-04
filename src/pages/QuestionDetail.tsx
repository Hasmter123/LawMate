import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import { Badge } from '@/components/Badge';
import { QuestionMeta } from '@/components/question/QuestionMeta';
import { db } from '@/db/db';
import { setDisputed, setReviewStatus } from '@/db/repos/questions';
import { formatDateTime } from '@/lib/format';
import { SOURCE_KIND_LABELS, SUBJECT_LABELS } from '@shared/constants';
import type { Source } from '@/schemas';

export default function QuestionDetail() {
  const { questionId } = useParams();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const question = useLiveQuery(async () => {
    if (!questionId) return undefined;
    return db.questions.get(questionId);
  }, [questionId]);
  const sourceIds = question?.sourceIds.join(',') ?? '';
  const sources = useLiveQuery(
    async () => {
      if (!question || question.sourceIds.length === 0) return [] as Source[];
      const rows = await db.sources.bulkGet(question.sourceIds);
      return rows.filter((s): s is Source => s !== undefined);
    },
    [sourceIds],
    [] as Source[],
  );

  if (!questionId) return null;
  if (question === undefined) {
    return (
      <section className="mx-auto max-w-3xl">
        <p className="text-sm text-muted">题目不存在或已删除。</p>
        <Link to="/bank" className="mt-4 inline-block text-sm text-accent hover:underline">
          ← 返回题库
        </Link>
      </section>
    );
  }

  async function toggleReview(next: 'draft' | 'reviewed') {
    setBusy(true);
    setError(null);
    try {
      await setReviewStatus(questionId!, next);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function toggleDisputed() {
    setBusy(true);
    setError(null);
    try {
      await setDisputed(questionId!, !question!.disputed, question!.disputedNote);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mx-auto max-w-3xl">
      <nav className="mb-4 text-xs text-muted">
        <Link to="/bank" className="hover:text-ink">
          题库
        </Link>
        <span className="mx-1">/</span>
        <span>{SUBJECT_LABELS[question.subjectId] ?? question.subjectId}</span>
      </nav>

      <div className="mb-3">
        <QuestionMeta question={question} />
      </div>

      <p className="mb-3 text-[11px] text-muted">
        审核：
        {question.reviewStatus === 'reviewed'
          ? question.reviewedAt
            ? `${formatDateTime(question.reviewedAt)} 由「${
                question.reviewedBy === 'bulk' ? '批量通过' : question.reviewedBy === 'import' ? '导入自带' : '逐题核对'
              }」放行`
            : '已放行，但本次升级前审核、未留时间（早期数据）'
          : '尚未审核，不能进入练习'}
        {' · '}最后修改 {formatDateTime(question.updatedAt)}
      </p>

      <h1 className="text-base leading-relaxed font-medium whitespace-pre-wrap">{question.stem}</h1>

      <ul className="mt-4 space-y-2">
        {question.options.map((o) => {
          const correct = question.answerKeys.includes(o.key);
          return (
            <li
              key={o.key}
              className={`rounded-lg border px-3 py-2.5 text-sm ${
                correct ? 'border-good/50 bg-good/5' : 'border-line'
              }`}
            >
              <div className="flex gap-2">
                <span className="font-mono text-xs text-muted">{o.key}</span>
                <div className="flex-1">
                  <p className="whitespace-pre-wrap">{o.text}</p>
                  {o.explain ? (
                    <p className="mt-1 text-xs leading-relaxed text-muted">{o.explain}</p>
                  ) : null}
                </div>
                {correct ? <Badge tone="good">正确</Badge> : null}
              </div>
            </li>
          );
        })}
      </ul>

      {question.analysis ? (
        <div className="mt-4 rounded-xl border border-line p-4">
          <p className="text-xs text-muted">解析</p>
          <p className="mt-1 text-sm leading-relaxed whitespace-pre-wrap">{question.analysis}</p>
        </div>
      ) : null}

      {question.disputed && question.disputedNote ? (
        <div className="mt-3 rounded-xl border border-bad/40 p-4">
          <p className="text-xs text-bad">争议说明</p>
          <p className="mt-1 text-sm leading-relaxed">{question.disputedNote}</p>
        </div>
      ) : null}

      <div className="mt-4 rounded-xl border border-line p-4">
        <p className="text-xs text-muted">来源（{sources.length}）</p>
        {sources.length === 0 ? (
          <p className="mt-1 text-sm text-bad">该题没有来源，不能作为正式题目使用。</p>
        ) : (
          <ul className="mt-2 space-y-2 text-sm">
            {sources.map((s) => (
              <li key={s.id} className="flex flex-wrap items-baseline gap-2">
                <Badge tone="accent">{SOURCE_KIND_LABELS[s.kind]}</Badge>
                <span>{s.title}</span>
                {s.locator ? <span className="text-xs text-muted">{s.locator}</span> : null}
                {s.url ? (
                  <a
                    href={s.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs text-accent hover:underline"
                  >
                    原文链接
                  </a>
                ) : null}
                {s.note ? <span className="text-xs text-muted">— {s.note}</span> : null}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void toggleReview(question.reviewStatus === 'reviewed' ? 'draft' : 'reviewed')
          }
          className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-40"
        >
          {question.reviewStatus === 'reviewed' ? '撤回为待审核' : '标记为已核对'}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void toggleDisputed()}
          className="rounded-lg border border-line px-4 py-2 text-sm disabled:opacity-40"
        >
          {question.disputed ? '取消争议标记' : '标记为有争议'}
        </button>
        <span className="text-xs text-muted">
          只有「已审核」的题才会进入练习；无来源的题导入时已强制为待审核。
        </span>
      </div>

      {error ? <p className="mt-3 text-sm text-bad">{error}</p> : null}

      <p className="mt-6 text-[11px] text-muted">
        id <code className="font-mono">{question.id}</code> · 内容指纹{' '}
        <code className="font-mono">{question.contentHash}</code>
      </p>
    </section>
  );
}
