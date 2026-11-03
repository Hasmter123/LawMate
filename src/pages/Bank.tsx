import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { ImportPanel } from '@/components/import/ImportPanel';
import { QuestionMeta } from '@/components/question/QuestionMeta';
import { bulkSetReviewStatusByFilter, countByReviewStatus, listQuestions } from '@/db/repos/questions';
import { downloadJson, exportBank } from '@/useCases/exportBank';
import { QUESTION_TYPE_LABELS, SUBJECTS, SUBJECT_LABELS } from '@shared/constants';
import type { QuestionType } from '@/schemas';

const PAGE_SIZE = 20;

export default function Bank() {
  const [subject, setSubject] = useState('');
  const [type, setType] = useState<'' | QuestionType>('');
  const [review, setReview] = useState<'' | 'draft' | 'reviewed'>('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [showImport, setShowImport] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const data = useLiveQuery(
    () =>
      listQuestions(
        {
          ...(subject ? { subjectId: subject } : {}),
          ...(type ? { type } : {}),
          ...(review ? { reviewStatus: review } : {}),
          ...(search.trim() ? { search } : {}),
        },
        page,
        PAGE_SIZE,
      ),
    [subject, type, review, search, page],
    { rows: [], total: 0 },
  );

  const reviewCounts = useLiveQuery(() => countByReviewStatus(), [], {
    draft: 0,
    reviewed: 0,
    rejected: 0,
  });

  const totalPages = Math.max(1, Math.ceil(data.total / PAGE_SIZE));

  async function handleExport() {
    try {
      const bank = await exportBank({ ...(subject ? { subjectId: subject } : {}) });
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      downloadJson(bank, `lawmate-bank-${stamp}.json`);
      setError(null);
    } catch (e) {
      setError(`导出失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async function handleBulkReview() {
    if (!window.confirm(`确定把当前筛选的 ${data.total} 道题标记为「已核对」？`)) return;
    try {
      const n = await bulkSetReviewStatusByFilter(
        {
          ...(subject ? { subjectId: subject } : {}),
          ...(type ? { type } : {}),
          ...(search.trim() ? { search } : {}),
        },
        'reviewed',
      );
      setNote(`已标记 ${n} 道题为已核对`);
      setError(null);
      setPage(0);
    } catch (e) {
      setError(`批量操作失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  return (
    <section className="mx-auto max-w-4xl">
      <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs tracking-widest text-accent uppercase">题库</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">题目</h1>
        </div>
        <div className="flex flex-wrap gap-2 text-sm">
          <button
            type="button"
            onClick={() => setShowImport((v) => !v)}
            className="rounded-lg border border-line px-3 py-1.5 hover:bg-surface-2"
          >
            {showImport ? '收起导入' : '导入题库'}
          </button>
          <button
            type="button"
            onClick={() => void handleExport()}
            className="rounded-lg border border-line px-3 py-1.5 hover:bg-surface-2"
          >
            导出 JSON
          </button>
        </div>
      </header>

      {error ? <p className="mb-3 text-sm text-bad">{error}</p> : null}
      {note ? <p className="mb-3 text-sm text-good">{note}</p> : null}

      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted">
        <span>共 {data.total} 题</span>
        <span>待审核 {reviewCounts.draft}</span>
        <span>已审核 {reviewCounts.reviewed}</span>
        {reviewCounts.rejected > 0 ? <span>已驳回 {reviewCounts.rejected}</span> : null}
        <Link to="/practice" className="text-accent hover:underline">
          去练习 →
        </Link>
      </div>

      {review === 'draft' && data.total > 0 ? (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface-2/50 px-3 py-2 text-xs">
          <span className="text-muted">
            已筛选出 {data.total} 道待审核题。请先翻看确认，再批量通过。
          </span>
          <button
            type="button"
            onClick={() => void handleBulkReview()}
            className="rounded border border-accent px-2.5 py-1 text-accent hover:bg-accent-soft"
          >
            全部标记为已核对（{data.total}）
          </button>
        </div>
      ) : null}

      {showImport ? (
        <div className="mb-4">
          <ImportPanel onImported={() => setPage(0)} />
        </div>
      ) : null}

      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
        <select
          value={subject}
          onChange={(e) => {
            setSubject(e.target.value);
            setPage(0);
          }}
          className="rounded-lg border border-line bg-surface px-2 py-1.5"
          aria-label="按科目筛选"
        >
          <option value="">全部科目</option>
          {SUBJECTS.map((s) => (
            <option key={s.code} value={s.code}>
              {s.name}
            </option>
          ))}
        </select>

        <select
          value={type}
          onChange={(e) => {
            setType(e.target.value as '' | QuestionType);
            setPage(0);
          }}
          className="rounded-lg border border-line bg-surface px-2 py-1.5"
          aria-label="按题型筛选"
        >
          <option value="">全部题型</option>
          {Object.entries(QUESTION_TYPE_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>

        <select
          value={review}
          onChange={(e) => {
            setReview(e.target.value as '' | 'draft' | 'reviewed');
            setPage(0);
          }}
          className="rounded-lg border border-line bg-surface px-2 py-1.5"
          aria-label="按审核状态筛选"
        >
          <option value="">全部状态</option>
          <option value="draft">待审核</option>
          <option value="reviewed">已审核</option>
        </select>

        <input
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(0);
          }}
          placeholder="搜索题干 / 标签"
          className="min-w-[10rem] flex-1 rounded-lg border border-line bg-surface px-2 py-1.5"
          aria-label="搜索题目"
        />
      </div>

      {data.rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line p-8 text-center text-sm text-muted">
          {data.total === 0 && !subject && !type && !review && !search ? (
            <>
              题库是空的。点上面的「导入题库」载入 JSON 文件；导入前会先给出预检报告。
              <br />
              没有任何来源的题不会被当作正式题目使用。
            </>
          ) : (
            '没有符合筛选条件的题目。'
          )}
        </div>
      ) : (
        <ul className="divide-y divide-line rounded-xl border border-line">
          {data.rows.map((q) => (
            <li key={q.id}>
              <Link to={`/bank/q/${q.id}`} className="block px-4 py-3 hover:bg-surface-2/60">
                <div className="mb-1.5">
                  <QuestionMeta question={q} />
                </div>
                <p className="line-clamp-2 text-sm leading-relaxed">{q.stem}</p>
                <p className="mt-1 text-[11px] text-muted">
                  作答 {q.stats.attempts} 次 · 正确 {q.stats.correct} 次 ·{' '}
                  {SUBJECT_LABELS[q.subjectId] ?? q.subjectId}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {totalPages > 1 ? (
        <div className="mt-4 flex items-center justify-between text-sm">
          <button
            type="button"
            disabled={page === 0}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            className="rounded-lg border border-line px-3 py-1.5 disabled:opacity-40"
          >
            上一页
          </button>
          <span className="text-muted">
            {page + 1} / {totalPages}
          </span>
          <button
            type="button"
            disabled={page + 1 >= totalPages}
            onClick={() => setPage((p) => p + 1)}
            className="rounded-lg border border-line px-3 py-1.5 disabled:opacity-40"
          >
            下一页
          </button>
        </div>
      ) : null}
    </section>
  );
}
