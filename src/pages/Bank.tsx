import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { ImportPanel } from '@/components/import/ImportPanel';
import { Icon } from '@/components/Icon';
import { btn, field } from '@/components/ui';
import { QuestionRow } from '@/components/question/QuestionRow';
import { groupByChapter } from '@/domain/bankView';
import { listQuestions } from '@/db/repos/questions';
import { downloadJson, exportBank } from '@/useCases/exportBank';
import { QUESTION_TYPE_LABELS, SUBJECTS, CHAPTERS, CHAPTER_LABELS } from '@shared/constants';
import type { Question, QuestionType } from '@/schemas';

const PAGE_SIZE = 20;

type ViewMode = 'paged' | 'grouped';
type Density = 'comfort' | 'compact';

/** 视图偏好存 localStorage：题库是高频页，每次进来重选一遍很烦。隐私模式下读不到就退回默认值。 */
function readPref<T extends string>(key: string, fallback: T, allowed: readonly T[]): T {
  try {
    const v = localStorage.getItem(key);
    return allowed.includes(v as T) ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}

const VIEW_MODES = ['paged', 'grouped'] as const;
const DENSITIES = ['comfort', 'compact'] as const;
const VIEW_LABELS: Record<ViewMode, string> = { paged: '分页', grouped: '按章分组' };
const DENSITY_LABELS: Record<Density, string> = { comfort: '宽松', compact: '紧凑' };

export default function Bank() {
  const [subject, setSubject] = useState('');
  const [chapter, setChapter] = useState('');
  const [type, setType] = useState<'' | QuestionType>('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [showImport, setShowImport] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [view, setView] = useState<ViewMode>(() => readPref('lawmate.bank.view', 'paged', VIEW_MODES));
  const [density, setDensity] = useState<Density>(() =>
    readPref('lawmate.bank.density', 'comfort', DENSITIES),
  );

  useEffect(() => {
    try {
      localStorage.setItem('lawmate.bank.view', view);
    } catch {
      /* 写不了就算了，不影响本次视图 */
    }
  }, [view]);

  useEffect(() => {
    try {
      localStorage.setItem('lawmate.bank.density', density);
    } catch {
      /* 同上 */
    }
  }, [density]);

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

  // 分组视图必须跨页：一次取当前筛选的全部题（个人规模数百题可接受，见 repos/questions 注释）
  const grouped = useLiveQuery(
    async () => {
      if (view !== 'grouped') return null;
      const { rows, total } = await listQuestions(
        {
          ...(subject ? { subjectId: subject } : {}),
          ...(chapter ? { chapterId: chapter } : {}),
          ...(type ? { type } : {}),
          ...(search.trim() ? { search } : {}),
        },
        0,
        5000,
      );
      return { total, groups: groupByChapter(rows) };
    },
    [view, subject, chapter, type, search],
    null as { total: number; groups: { chapterId: string; items: Question[] }[] } | null,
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
    <section className="mx-auto max-w-[46rem]">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-[-0.015em] text-ink">题库</h1>
          <p className="mt-1.5 max-w-[62ch] text-sm leading-relaxed text-muted">
            导入即可练习，没有审核环节。答案或表述有问题，就在题目详情里标争议，它会在练习里带红提示。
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

      {notice ? (
        <div
          role="status"
          className="mb-3 flex items-start justify-between gap-3 border-l-2 border-accent bg-accent-soft px-3 py-2"
        >
          <p className="lm-mono text-[12.5px] leading-relaxed text-ink-2">{notice}</p>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="flex min-h-11 shrink-0 items-center px-2 text-[12.5px] text-muted transition-colors hover:text-ink md:min-h-0 md:py-0"
          >
            关闭
          </button>
        </div>
      ) : null}

      {showImport ? (
        <div className="mb-4">
          <ImportPanel
            onImported={(summary) => {
              setShowImport(false);
              setPage(0);
              setNotice(summary);
            }}
          />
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
          className={`${field} w-[9.5rem] pr-2`}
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
            className={`${field} w-[9.5rem] pr-2`}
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
          className={`${field} w-[9.5rem] pr-2`}
          aria-label="按题型筛选"
        >
          <option value="">全部题型</option>
          {Object.entries(QUESTION_TYPE_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>

      </div>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex overflow-hidden rounded-ctl border border-line" role="group" aria-label="列表视图">
            {VIEW_MODES.map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => {
                  setView(value);
                  setPage(0);
                }}
                aria-pressed={view === value}
                className={`min-h-11 px-3 text-[11.5px] transition-colors md:min-h-8 md:px-2.5 ${
                  view === value
                    ? 'bg-accent-soft font-medium text-accent'
                    : 'text-muted hover:bg-surface-2 hover:text-ink'
                }`}
              >
                {VIEW_LABELS[value]}
              </button>
            ))}
          </div>
          <div className="flex overflow-hidden rounded-ctl border border-line" role="group" aria-label="列表密度">
            {DENSITIES.map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setDensity(value)}
                aria-pressed={density === value}
                className={`min-h-11 px-3 text-[11.5px] transition-colors md:min-h-8 md:px-2.5 ${
                  density === value
                    ? 'bg-accent-soft font-medium text-accent'
                    : 'text-muted hover:bg-surface-2 hover:text-ink'
                }`}
              >
                {DENSITY_LABELS[value]}
              </button>
            ))}
          </div>
        </div>
        <span className="lm-mono text-[11.5px] text-muted">
          {view === 'grouped' ? `共 ${grouped?.total ?? data.total} 题 · 按章` : `共 ${data.total} 题`}
        </span>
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
      ) : view === 'grouped' ? (
        <div className="border-t border-line">
          {grouped === null ? (
            <p className="py-6 text-center text-sm text-muted">正在按章归并…</p>
          ) : (
            grouped.groups.map((group) => (
              <section key={group.chapterId || 'none'}>
                <h2 className="lm-mono sticky top-[52px] z-[1] flex items-baseline justify-between gap-3 border-b border-line bg-surface py-2 text-[11px] tracking-[0.04em] text-muted md:top-0">
                  <span>
                    {group.chapterId ? (CHAPTER_LABELS[group.chapterId] ?? group.chapterId) : '未归章'}
                  </span>
                  <span>{group.items.length} 题</span>
                </h2>
                <ul>
                  {group.items.map((q, i) => (
                    <QuestionRow
                      key={q.id}
                      question={q}
                      index={i}
                      compact={density === 'compact'}
                    />
                  ))}
                </ul>
              </section>
            ))
          )}
        </div>
      ) : (
        <ul className="border-t border-line">
          {data.rows.map((q, i) => (
            <QuestionRow
              key={q.id}
              question={q}
              index={page * PAGE_SIZE + i}
              compact={density === 'compact'}
            />
          ))}
        </ul>
      )}

      {view === 'paged' && totalPages > 1 ? (
        <div className="mt-4 flex items-center justify-between gap-3 text-sm">
          <button
            type="button"
            disabled={page === 0}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            className={btn.outline}
          >
            上一页
          </button>
          <span className="lm-mono text-[11.5px] text-muted">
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
