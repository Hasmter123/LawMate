import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { ImportPanel } from '@/components/import/ImportPanel';
import { Icon } from '@/components/Icon';
import { btn, field } from '@/components/ui';
import { QuestionMeta } from '@/components/question/QuestionMeta';
import { listQuestions } from '@/db/repos/questions';
import { downloadJson, exportBank } from '@/useCases/exportBank';
import { QUESTION_TYPE_LABELS, SUBJECTS, CHAPTERS, CHAPTER_LABELS } from '@shared/constants';
import type { QuestionType } from '@/schemas';

const PAGE_SIZE = 20;

export default function Bank() {
  const [subject, setSubject] = useState('');
  const [chapter, setChapter] = useState('');
  const [type, setType] = useState<'' | QuestionType>('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [showImport, setShowImport] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const data = useLiveQuery(
    () =>
      listQuestions(
        {
          ...(subject ? { subjectId: subject } : {}),
          ...(chapter ? { chapterId: chapter } : {}),
          ...(type ? { type } : {}),
          ...(search.trim() ? { search } : {}),
        },
        page,
        PAGE_SIZE,
      ),
    [subject, chapter, type, search, page],
    { rows: [], total: 0 },
  );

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

  return (
    <section className="mx-auto max-w-4xl">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-[-0.015em] text-ink">题库</h1>
          <p className="mt-1.5 max-w-[62ch] text-sm leading-relaxed text-muted">
            导入即可练习，没有审核环节。答案或表述有问题，就在题目详情里标争议——它会在练习里带红提示。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowImport((v) => !v)}
            className={showImport || data.total > 0 ? btn.outline : btn.primary}
          >
            {showImport ? '收起导入' : '导入题库'}
          </button>
          <button
            type="button"
            onClick={() => void handleExport()}
            className={btn.quiet}
            title="把当前筛选结果导出成 JSON"
          >
            导出 JSON
          </button>
          <Link to="/practice" className={btn.quiet}>
            去练习
            <Icon name="arrowRight" className="h-3.5 w-3.5" />
          </Link>
        </div>
      </header>

      {error ? (
        <p className="mb-3 rounded-ctl border border-bad/40 px-3 py-2 text-sm text-bad">{error}</p>
      ) : null}

      {showImport ? (
        <div className="mb-4">
          <ImportPanel onImported={() => setPage(0)} />
        </div>
      ) : null}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[13rem] flex-1">
          <Icon
            name="search"
            className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-muted"
          />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
            placeholder="搜索题干或标签"
            className={`${field} w-full pl-8`}
            aria-label="搜索题目"
          />
        </div>

        <select
          value={subject}
          onChange={(e) => {
            setSubject(e.target.value);
            setChapter('');
            setPage(0);
          }}
          className={`${field} pr-2`}
          aria-label="按科目筛选"
        >
          <option value="">全部科目</option>
          {SUBJECTS.map((s) => (
            <option key={s.code} value={s.code}>
              {s.name}
            </option>
          ))}
        </select>

        {subject && (CHAPTERS[subject]?.length ?? 0) > 0 ? (
          <select
            value={chapter}
            onChange={(e) => {
              setChapter(e.target.value);
              setPage(0);
            }}
            className={`${field} pr-2`}
            aria-label="按章节筛选"
          >
            <option value="">全部章节</option>
            {CHAPTERS[subject]!.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name}
              </option>
            ))}
          </select>
        ) : null}

        <select
          value={type}
          onChange={(e) => {
            setType(e.target.value as '' | QuestionType);
            setPage(0);
          }}
          className={`${field} pr-2`}
          aria-label="按题型筛选"
        >
          <option value="">全部题型</option>
          {Object.entries(QUESTION_TYPE_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>

        <span className="ml-auto text-xs text-muted tabular-nums">共 {data.total} 题</span>
      </div>

      {data.rows.length === 0 ? (
        data.total === 0 && !subject && !type && !search ? (
          <div className="rounded-card border border-line bg-surface-2/50 px-5 py-10 text-center">
            <h2 className="text-base font-medium text-ink">题库是空的</h2>
            <p className="mx-auto mt-1.5 max-w-[46ch] text-sm leading-relaxed text-muted">
              载入一份 JSON 题库文件。导入前会先跑预检：多少题、哪几道缺来源、有没有重复题干——确认了才写库。
            </p>
            <button type="button" onClick={() => setShowImport(true)} className={`${btn.primary} mt-4`}>
              选择文件导入
            </button>
          </div>
        ) : (
          <div className="rounded-card border border-line bg-surface-2/50 px-5 py-10 text-center">
            <p className="text-sm text-ink-2">没有符合筛选条件的题目。</p>
            <button
              type="button"
              onClick={() => {
                setSubject('');
                setChapter('');
                setType('');
                setSearch('');
                setPage(0);
              }}
              className={`${btn.quiet} mt-3`}
            >
              清除筛选条件
            </button>
          </div>
        )
      ) : (
        <ul className="overflow-hidden rounded-card border border-line bg-surface">
          {data.rows.map((q) => (
            <li key={q.id} className="border-b border-line last:border-0">
              <Link
                to={`/bank/q/${q.id}`}
                className="block px-4 py-3.5 transition-colors hover:bg-surface-2/60"
              >
                <QuestionMeta question={q} />
                <p className="mt-1.5 line-clamp-2 text-sm leading-relaxed text-ink">{q.stem}</p>
                <p className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-muted">
                  {q.chapterId ? (
                    <span>{CHAPTER_LABELS[q.chapterId] ?? q.chapterId}</span>
                  ) : null}
                  <span className="tabular-nums">作答 {q.stats.attempts} 次</span>
                  <span className="tabular-nums">正确 {q.stats.correct} 次</span>
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {totalPages > 1 ? (
        <div className="mt-4 flex items-center justify-between gap-3 text-sm">
          <button
            type="button"
            disabled={page === 0}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            className={btn.outline}
          >
            上一页
          </button>
          <span className="text-xs text-muted tabular-nums">
            {page + 1} / {totalPages}
          </span>
          <button
            type="button"
            disabled={page + 1 >= totalPages}
            onClick={() => setPage((p) => p + 1)}
            className={btn.outline}
          >
            下一页
          </button>
        </div>
      ) : null}
    </section>
  );
}
