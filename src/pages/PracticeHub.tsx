/**
 * 刷题：题库清单 + 组卷入口。
 *
 * 一屏里两件事：看清库里有什么（搜索/科目/数量），以及马上开一组。
 * 组卷参数收进弹层——每天真正要改的只有"几道题"，把它钉在页面上反而占地方。
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';

import { Icon } from '@/components/Icon';
import {
  Button,
  Card,
  Chips,
  EmptyState,
  SearchField,
  Segmented,
  Sheet,
  SubjectPill,
} from '@/components/kit';
import { useOpenImport } from '@/components/import/importContext';
import { QuestionBankManager } from '@/components/import/QuestionBankManager';
import { db } from '@/db/db';
import {
  listQuestionBanksWithStats,
  resolveQuestionBankId,
  type QuestionBankSummary,
} from '@/db/repos/questionBanks';
import { getSettings } from '@/db/repos/settings';
import { resolveDisputeMeta } from '@/domain/dispute';
import {
  loadPracticeScope,
  reconcilePracticeScope,
  savePracticeScope,
  subscribePracticeScope,
  type PracticeBankScope,
  type PracticeScopePrefs,
} from '@/domain/practiceScope';
import { matchesFilter, type SelectionFilter } from '@/domain/selection';
import type { Question, QuestionType, SubjectCode, WrongItem } from '@/schemas';
import { startSession, startWrongbookSession } from '@/useCases/practice';
import { CHAPTERS, QUESTION_TYPE_LABELS, SUBJECTS, SUBJECT_LABELS } from '@shared/constants';

const SUBJECT_FILTERS = [
  { value: 'all', label: '全部' },
  ...SUBJECTS.filter((s) => s.code !== 'maogai').map((s) => ({ value: s.code, label: s.name })),
];

export default function PracticeHub() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const openImport = useOpenImport();
  const [query, setQuery] = useState('');
  const [subject, setSubject] = useState('all');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [bankManagerOpen, setBankManagerOpen] = useState(false);

  // 刷题范围筛选（位于组卷配置栏顶部，持久化到 localStorage 并跨导入/删除同步）
  const [scopePrefs, setScopePrefs] = useState<PracticeScopePrefs>(() => loadPracticeScope());
  const bankScope = scopePrefs.scope;
  const selectedBankIds = scopePrefs.selectedBankIds;
  const unattemptedOnly = scopePrefs.unattemptedOnly;

  function updateScopePrefs(updater: (prev: PracticeScopePrefs) => PracticeScopePrefs) {
    setScopePrefs((prev) => savePracticeScope(updater(prev)));
  }

  function setBankScope(next: PracticeBankScope) {
    updateScopePrefs((prev) => ({ ...prev, scope: next }));
  }

  function setUnattemptedOnly(next: boolean) {
    updateScopePrefs((prev) => ({ ...prev, unattemptedOnly: next }));
  }

  // 错题重刷快捷入口筛选（按科目 / bankId 简单过滤）
  const [wrongSubject, setWrongSubject] = useState<SubjectCode | ''>('');
  const [wrongBankId, setWrongBankId] = useState('');

  // 组卷参数
  const [pickSubject, setPickSubject] = useState('');
  const [chapterId, setChapterId] = useState('');
  /** 题型筛选：'' = 不限。法条背诵题是 subjective，混在客观题里会打断节奏 */
  const [pickType, setPickType] = useState<QuestionType | ''>('');
  const [count, setCount] = useState(10);
  const [mode, setMode] = useState<'practice' | 'exam'>('practice');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const questions = useLiveQuery(
    () => db.questions.filter((q) => q.status !== 'retired').toArray(),
    [],
    [] as Question[],
  );
  const banksQuery = useLiveQuery(() => listQuestionBanksWithStats(), []);
  const banks = useMemo(() => banksQuery ?? ([] as QuestionBankSummary[]), [banksQuery]);
  const banksLoaded = banksQuery !== undefined;
  const openWrongs = useLiveQuery(
    () => db.wrongItems.where('status').equals('open').toArray(),
    [],
    [] as WrongItem[],
  );
  const settings = useLiveQuery(() => getSettings(), []);

  useEffect(() => subscribePracticeScope(setScopePrefs), []);

  // 题库列表变更（例如级联删除）时自动清理失效的 selectedBankIds 并安全回退
  useEffect(() => {
    if (!banksLoaded) return;
    const reconciled = reconcilePracticeScope(banks.map((b) => b.id));
    setScopePrefs(reconciled);
  }, [banksLoaded, banks]);

  /** 自动锁定 importedAt 最新的非空题库；若本地仅有 1 个题库则直接选中它。 */
  const latestBank = useMemo(
    () => banks.find((b) => b.actualCount > 0) ?? banks[0] ?? null,
    [banks],
  );

  /** 解析当前生效的题库 ID 范围：undefined 表示全部本地题库。 */
  const effectiveBankIds = useMemo<string[] | undefined>(() => {
    if (banks.length === 0) return undefined;
    if (bankScope === 'latest') {
      return latestBank ? [latestBank.id] : undefined;
    }
    if (bankScope === 'selected') {
      return selectedBankIds;
    }
    return undefined;
  }, [banks.length, bankScope, latestBank, selectedBankIds]);

  // 结算页的「重练错题」带 ?wrongOnly=<sessionId>：只组这一组里答错的题，并直接开考
  const wrongOnly = params.get('wrongOnly');
  const wrongOnlyStarted = useRef(false);

  // 顶栏「开始刷题」带 ?start=1 过来：直接弹组卷，不用再点一次
  useEffect(() => {
    if (params.get('start') === '1') {
      setSheetOpen(true);
      setParams({}, { replace: true });
    }
  }, [params, setParams]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return questions
      .filter((item) => subject === 'all' || item.subjectId === subject)
      .filter((item) => {
        if (!q) return true;
        return (
          item.stem.toLowerCase().includes(q) ||
          item.analysis.toLowerCase().includes(q) ||
          item.tags.some((t) => t.toLowerCase().includes(q))
        );
      });
  }, [questions, subject, query]);

  const chapters = pickSubject ? (CHAPTERS[pickSubject] ?? []) : [];

  // 只列出库里真实存在的题型：空题型按钮比没有按钮更误导
  const typeFilters = useMemo(() => {
    const counts = new Map<string, number>();
    for (const q of questions) counts.set(q.type, (counts.get(q.type) ?? 0) + 1);
    return [
      { value: 'all', label: '不限' },
      ...(Object.keys(QUESTION_TYPE_LABELS) as QuestionType[])
        .filter((t) => (counts.get(t) ?? 0) > 0)
        .map((t) => ({ value: t, label: QUESTION_TYPE_LABELS[t] })),
    ];
  }, [questions]);

  /** 与 startSession 共用同一套 SelectionFilter + matchesFilter，保证展示题数与实际进题一致。 */
  const activeFilter = useMemo<SelectionFilter | null>(() => {
    if (effectiveBankIds !== undefined && effectiveBankIds.length === 0) {
      return null;
    }
    return {
      ...(effectiveBankIds && effectiveBankIds.length > 0 ? { bankIds: effectiveBankIds } : {}),
      ...(unattemptedOnly ? { unattemptedOnly: true } : {}),
      ...(pickSubject ? { subjectId: pickSubject } : {}),
      ...(chapterId ? { chapterId } : {}),
      ...(pickType ? { type: pickType } : {}),
    };
  }, [effectiveBankIds, unattemptedOnly, pickSubject, chapterId, pickType]);

  /** 当前组卷条件下还剩多少题——组出 0 题再报错，体验太差。 */
  const available = useMemo(() => {
    if (!activeFilter) return 0;
    return questions.filter((q) => matchesFilter(q, activeFilter)).length;
  }, [questions, activeFilter]);

  /** 忽略「仅练未刷新题」时的命中题数，用于给出精准的 0 题引导提示。 */
  const availableIgnoringUnattempted = useMemo(() => {
    if (!activeFilter) return 0;
    const withoutUnattempted: SelectionFilter = { ...activeFilter, unattemptedOnly: false };
    return questions.filter((q) => matchesFilter(q, withoutUnattempted)).length;
  }, [questions, activeFilter]);

  const emptyAvailableReason = useMemo(() => {
    if (available > 0) return null;
    if (bankScope === 'selected' && selectedBankIds.length === 0) {
      return '请至少勾选一个本地题库，或切换为「最近导入」/「全部本地题库」。';
    }
    if (unattemptedOnly && availableIgnoringUnattempted > 0) {
      return '当前题库已全部刷完，可关闭「仅练未刷」或切换其他题库。';
    }
    return '当前题库与题型组合下没有可用题目，请切换题库、科目或题型。';
  }, [available, bankScope, selectedBankIds.length, unattemptedOnly, availableIgnoringUnattempted]);

  useEffect(() => {
    if (!wrongOnly || wrongOnlyStarted.current || !settings) return;
    wrongOnlyStarted.current = true;
    void handleStart();
    // handleStart 只依赖设置与 wrongOnly；刻意不写进依赖，避免组卷参数变化时重复开考
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wrongOnly, settings]);

  async function handleStart() {
    if (!settings) return;
    setBusy(true);
    setError(null);
    try {
      let wrongIds: string[] = [];
      if (wrongOnly) {
        const rows = await db.attempts.where('sessionId').equals(wrongOnly).toArray();
        wrongIds = rows.filter((a) => a.verdict !== 'correct').map((a) => a.questionId);
        if (wrongIds.length === 0) throw new Error('这一组没有错题。');
      }
      const { session } = await startSession({
        mode,
        ...(pickSubject ? { subjectId: pickSubject as (typeof SUBJECTS)[number]['code'] } : {}),
        ...(chapterId ? { chapterId } : {}),
        ...(pickType ? { type: pickType } : {}),
        ...(effectiveBankIds && effectiveBankIds.length > 0 ? { bankIds: effectiveBankIds } : {}),
        ...(unattemptedOnly ? { unattemptedOnly: true } : {}),
        ...(wrongOnly && wrongIds.length > 0
          ? { questionIds: wrongIds, count: wrongIds.length }
          : { count: Math.min(count, available) }),
        policy: settings.scoringPolicy,
        instantFeedback: mode === 'practice',
      });
      setSheetOpen(false);
      navigate(`/practice/session/${session.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const questionById = useMemo(
    () => new Map(questions.map((q) => [q.id, q])),
    [questions],
  );

  const wrongSubjectOptions = useMemo(() => {
    const ids = new Set(openWrongs.map((w) => w.subjectId).filter(Boolean));
    return SUBJECTS.filter((s) => ids.has(s.code));
  }, [openWrongs]);

  const wrongBankOptions = useMemo(() => {
    const bankIds = new Set<string>();
    for (const w of openWrongs) {
      const q = questionById.get(w.questionId);
      if (q) bankIds.add(resolveQuestionBankId(q));
    }
    return banks.filter((b) => bankIds.has(b.id));
  }, [openWrongs, questionById, banks]);

  const filteredOpenWrongs = useMemo(
    () =>
      openWrongs.filter((w) => {
        if (wrongSubject && w.subjectId !== wrongSubject) return false;
        if (wrongBankId) {
          const q = questionById.get(w.questionId);
          if (!q || resolveQuestionBankId(q) !== wrongBankId) return false;
        }
        return true;
      }),
    [openWrongs, wrongSubject, wrongBankId, questionById],
  );

  async function handleStartWrongbook() {
    if (!settings) return;
    setBusy(true);
    setError(null);
    try {
      const { session } = await startWrongbookSession(settings.scoringPolicy, {
        ...(wrongSubject ? { subjectId: wrongSubject } : {}),
        ...(wrongBankId ? { bankId: wrongBankId } : {}),
      });
      navigate(`/practice/session/${session.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleQuickStartLatestBank() {
    if (!settings || !latestBank) return;
    setBusy(true);
    setError(null);
    try {
      const hasUnattempted = latestBank.attemptedCount < latestBank.actualCount;
      const { session } = await startSession({
        mode: 'practice',
        bankIds: [latestBank.id],
        ...(hasUnattempted ? { unattemptedOnly: true } : {}),
        count: Math.min(10, latestBank.actualCount),
        policy: settings.scoringPolicy,
        instantFeedback: true,
      });
      navigate(`/practice/session/${session.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  function toggleSelectedBank(bankId: string) {
    updateScopePrefs((prev) => ({
      ...prev,
      selectedBankIds: prev.selectedBankIds.includes(bankId)
        ? prev.selectedBankIds.filter((id) => id !== bankId)
        : [...prev.selectedBankIds, bankId],
    }));
  }

  return (
    <div className="space-y-3.5 pb-[calc(76px+env(safe-area-inset-bottom))] lm-fade-in md:pb-0">
      {/* 响应式顶部栏：<768px 纵向三层防挤竖排；>=768px 恢复左标题右按钮单行 */}
      <header className="space-y-2.5 md:flex md:flex-wrap md:items-center md:justify-between md:gap-3 md:space-y-0">
        <h1 className="m-0 min-w-0 whitespace-nowrap font-display text-[22px] leading-[1.3] font-bold text-ink md:text-[24px]">
          题库与刷题
        </h1>
        <div className="space-y-2 md:flex md:min-w-0 md:flex-wrap md:items-center md:justify-end md:gap-2 md:space-y-0">
          <div className="grid grid-cols-2 gap-2 md:contents">
            <Button
              variant="ghost"
              onClick={() => setBankManagerOpen(true)}
              className="h-11 w-full shrink-0 justify-center whitespace-nowrap md:h-auto md:min-h-[44px] md:w-auto"
            >
              管理本地题库
            </Button>
            <Button
              variant="ghost"
              onClick={() => setSheetOpen(true)}
              className="h-11 w-full shrink-0 justify-center whitespace-nowrap md:h-auto md:min-h-[44px] md:w-auto"
            >
              组卷
            </Button>
          </div>
          <Button
            onClick={handleStart}
            disabled={busy || !settings || available === 0}
            className="h-12 w-full shrink-0 justify-center whitespace-nowrap md:w-auto"
          >
            <Icon name="play" className="h-3.5 w-3.5 shrink-0" />
            {questions.length > 0 ? `开始刷题（${available} 题）` : '开始刷题'}
          </Button>
        </div>
      </header>

      {latestBank ? (() => {
        const remaining = Math.max(0, latestBank.actualCount - latestBank.attemptedCount);
        const pct =
          latestBank.actualCount > 0
            ? Math.round((latestBank.attemptedCount / latestBank.actualCount) * 100)
            : 0;
        return (
          <Card className="space-y-2.5 border-accent/25 bg-accent-soft/20 px-4 py-3">
            <div className="flex flex-col gap-2.5 min-[361px]:flex-row min-[361px]:items-center min-[361px]:justify-between">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="shrink-0 whitespace-nowrap rounded bg-accent-soft px-1.5 py-0.5 text-[10px] font-semibold text-accent">
                    最近导入
                  </span>
                  <span className="truncate text-[13.5px] font-semibold text-ink">
                    {latestBank.name}
                  </span>
                </div>
                <p className="mt-1 text-[11.5px] leading-relaxed text-muted tabular-nums">
                  {latestBank.category} · 已刷 {latestBank.attemptedCount}/{latestBank.actualCount} 题
                  {remaining > 0 ? ` · 剩 ${remaining} 未刷` : ' · 已全刷完'}
                </p>
              </div>
              <Button
                onClick={() => void handleQuickStartLatestBank()}
                disabled={busy || !settings || latestBank.actualCount === 0}
                className="min-h-[44px] w-full shrink-0 justify-center whitespace-nowrap min-[361px]:w-auto"
              >
                {remaining > 0 ? `速刷 ${Math.min(10, remaining)} 道新题` : '再刷 10 题'}
              </Button>
            </div>
            <div className="h-1 w-full overflow-hidden rounded-full bg-surface-3">
              <div
                className="h-full rounded-full bg-accent transition-[width] duration-300"
                style={{ width: `${pct}%` }}
              />
            </div>
          </Card>
        );
      })() : null}

      {openWrongs.length > 0 ? (
        <Card className="space-y-2.5 border-bad/25 bg-bad-soft/30 px-4 py-3">
          <div className="flex flex-col gap-2.5 min-[361px]:flex-row min-[361px]:items-center min-[361px]:justify-between">
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-semibold text-ink">
                错题重刷 · {openWrongs.length} 道待攻克
              </p>
              <p className="mt-0.5 text-[11.5px] leading-relaxed text-muted">
                选项随机洗牌防背位置，连对 {settings?.masteryConsecutiveCorrect ?? 2} 次自动移出
              </p>
            </div>
            <Button
              onClick={() => void handleStartWrongbook()}
              disabled={busy || !settings || filteredOpenWrongs.length === 0}
              className="min-h-[48px] w-full shrink-0 justify-center whitespace-nowrap min-[361px]:w-auto"
            >
              错题重刷（{filteredOpenWrongs.length} 题）
            </Button>
          </div>
          {wrongSubjectOptions.length > 1 || wrongBankOptions.length > 1 ? (
            <div
              className={`grid gap-2 border-t border-bad/15 pt-2 ${
                wrongSubjectOptions.length > 1 && wrongBankOptions.length > 1
                  ? 'grid-cols-2'
                  : 'grid-cols-1'
              }`}
            >
              {wrongSubjectOptions.length > 1 ? (
                <select
                  aria-label="错题重刷按科目筛选"
                  value={wrongSubject}
                  onChange={(e) => setWrongSubject(e.target.value as SubjectCode | '')}
                  className="h-11 w-full min-w-0 overflow-hidden text-ellipsis whitespace-nowrap rounded-ctl border border-line bg-card px-2.5 text-[12px] text-ink"
                >
                  <option value="">全部错题科目</option>
                  {wrongSubjectOptions.map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.name}
                    </option>
                  ))}
                </select>
              ) : null}
              {wrongBankOptions.length > 1 ? (
                <select
                  aria-label="错题重刷按题库筛选"
                  value={wrongBankId}
                  onChange={(e) => setWrongBankId(e.target.value)}
                  className="h-11 w-full min-w-0 overflow-hidden text-ellipsis whitespace-nowrap rounded-ctl border border-line bg-card px-2.5 text-[12px] text-ink"
                >
                  <option value="">全部错题题库</option>
                  {wrongBankOptions.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              ) : null}
            </div>
          ) : null}
        </Card>
      ) : null}

      {questions.length === 0 ? (
        <EmptyState
          icon="layers"
          title="题库还是空的"
          body="载入一份 JSON 题库文件。导入前会自动生成预检报告（题量、缺失来源、重复题干检查），确认后写入本地。"
          action={
            <div className="flex gap-2">
              <Button onClick={openImport}>导入 JSON 题库</Button>
              <Button variant="ghost" onClick={() => navigate('/knowledge')}>
                先看法条与案例
              </Button>
            </div>
          }
        />
      ) : (
        <>
          <SearchField value={query} onChange={setQuery} placeholder="搜索题干、解析或来源标签" />
          <Chips label="按科目筛选" value={subject} onChange={setSubject} options={SUBJECT_FILTERS} />
          <p className="text-[11.5px] text-faint tabular-nums">
            {subject === 'all'
              ? `全部题库 · 共 ${filtered.length} 题`
              : `全部题库（${SUBJECT_LABELS[subject] ?? subject}）· 共 ${filtered.length} 题`}
            {query.trim() ? ` · 关键词「${query.trim()}」` : ''}
          </p>

          <div className="space-y-2.5">
            {filtered.slice(0, 60).map((item) => {
              const dispute = resolveDisputeMeta(item);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigate(`/bank/q/${item.id}`)}
                  className="lm-card block w-full p-3.5 text-left transition-colors hover:border-accent/40"
                >
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <SubjectPill name={SUBJECT_LABELS[item.subjectId] ?? item.subjectId} />
                      <span className="shrink-0 text-[11px] text-muted">
                        {QUESTION_TYPE_LABELS[item.type]}
                      </span>
                      {dispute ? (
                        <span
                          title={dispute.title}
                          className={`shrink-0 rounded px-1.5 py-0.5 text-[10.5px] font-medium ${
                            dispute.tone === 'warn'
                              ? 'bg-warn-soft text-warn'
                              : 'bg-bad-soft text-bad'
                          }`}
                        >
                          {dispute.badgeLabel}
                        </span>
                      ) : null}
                    </div>
                    <span className="shrink-0 text-[11px] text-faint">
                      {item.stats.attempts > 0 ? `做过 ${item.stats.attempts} 次` : ''}
                    </span>
                  </div>
                  <p className="lm-prose line-clamp-2 text-[13px] leading-relaxed font-medium text-ink">
                    {item.stem}
                  </p>
                </button>
              );
            })}
            {filtered.length === 0 ? (
              <Card className="px-4 py-8 text-center text-[12.5px] text-muted">
                没有匹配的题目，换个关键词试试
              </Card>
            ) : null}
            {filtered.length > 60 ? (
              <p className="pt-1 text-center text-[11.5px] text-faint">
                只显示前 60 题，用搜索或科目缩小范围
              </p>
            ) : null}
          </div>
        </>
      )}

      <Sheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title="组一组题"
        footer={
          <div className="flex gap-2">
            <Button
              variant="ghost"
              className="min-h-[48px] min-w-[48px] flex-1 shrink-0 whitespace-nowrap"
              onClick={() => setSheetOpen(false)}
            >
              取消
            </Button>
            <Button
              className="min-h-[48px] min-w-[48px] flex-1 shrink-0 whitespace-nowrap"
              onClick={handleStart}
              disabled={busy || !settings || available === 0}
            >
              {busy ? '正在组卷…' : `开始刷题（${available} 题）`}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          {/* 刷题范围选择器（置顶） */}
          <div className="space-y-2.5 rounded-ctl border border-line bg-surface-2/40 p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[12.5px] font-semibold text-ink">刷题范围</p>
              <button
                type="button"
                onClick={() => {
                  setSheetOpen(false);
                  setBankManagerOpen(true);
                }}
                className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-ctl px-2 text-[12px] font-medium text-accent hover:bg-accent-soft/60"
              >
                管理本地题库
              </button>
            </div>
            <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="刷题范围">
              <button
                type="button"
                role="radio"
                aria-checked={bankScope === 'latest'}
                onClick={() => setBankScope('latest')}
                className={`flex min-h-[48px] min-w-[48px] shrink-0 flex-col items-center justify-center whitespace-nowrap rounded-ctl border px-2 py-1.5 text-center text-[12px] font-medium transition-colors ${
                  bankScope === 'latest'
                    ? 'border-accent bg-accent-soft text-accent'
                    : 'border-line bg-card text-ink-2'
                }`}
              >
                <span>最近导入</span>
                <span className="text-[10px] font-normal opacity-80">推荐</span>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={bankScope === 'selected'}
                onClick={() => {
                  updateScopePrefs((prev) => ({
                    ...prev,
                    scope: 'selected',
                    selectedBankIds:
                      prev.selectedBankIds.length === 0 && latestBank
                        ? [latestBank.id]
                        : prev.selectedBankIds,
                  }));
                }}
                className={`flex min-h-[48px] min-w-[48px] shrink-0 flex-col items-center justify-center whitespace-nowrap rounded-ctl border px-2 py-1.5 text-center text-[12px] font-medium transition-colors ${
                  bankScope === 'selected'
                    ? 'border-accent bg-accent-soft text-accent'
                    : 'border-line bg-card text-ink-2'
                }`}
              >
                <span>指定题库</span>
                <span className="text-[10px] font-normal opacity-80">可多选</span>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={bankScope === 'all'}
                onClick={() => setBankScope('all')}
                className={`flex min-h-[48px] min-w-[48px] shrink-0 flex-col items-center justify-center whitespace-nowrap rounded-ctl border px-2 py-1.5 text-center text-[12px] font-medium transition-colors ${
                  bankScope === 'all'
                    ? 'border-accent bg-accent-soft text-accent'
                    : 'border-line bg-card text-ink-2'
                }`}
              >
                <span>全部本地题库</span>
                <span className="text-[10px] font-normal opacity-80">{banks.length} 个</span>
              </button>
            </div>

            {bankScope === 'latest' && latestBank ? (
              <p className="text-[11.5px] text-muted">
                已锁定最新导入：<strong className="font-medium text-ink">{latestBank.name}</strong>（
                {latestBank.actualCount} 题）
              </p>
            ) : null}

            {bankScope === 'selected' ? (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {banks.map((b) => {
                  const checked = selectedBankIds.includes(b.id);
                  return (
                    <button
                      key={b.id}
                      type="button"
                      aria-pressed={checked}
                      onClick={() => toggleSelectedBank(b.id)}
                      className={`inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-full border px-3 text-[12px] transition-colors ${
                        checked
                          ? 'border-accent bg-accent-soft font-medium text-accent'
                          : 'border-line bg-card text-muted hover:text-ink'
                      }`}
                    >
                      {checked ? '✓ ' : ''}
                      {b.name}（{b.actualCount}）
                    </button>
                  );
                })}
              </div>
            ) : null}

            <label className="flex min-h-[48px] cursor-pointer items-center justify-between gap-2 border-t border-line/70 pt-1 text-[12.5px]">
              <span className="whitespace-nowrap text-ink-2">仅练未刷新题（做过 0 次）</span>
              <input
                type="checkbox"
                checked={unattemptedOnly}
                onChange={(e) => setUnattemptedOnly(e.target.checked)}
                className="h-5 w-5 shrink-0 accent-[var(--accent)]"
              />
            </label>
          </div>

          <div>
            <p className="mb-2 text-[12.5px] font-medium text-ink-2">科目</p>
            <Chips
              label="组卷科目"
              value={pickSubject || 'all'}
              onChange={(v) => {
                setPickSubject(v === 'all' ? '' : v);
                setChapterId('');
              }}
              options={SUBJECT_FILTERS}
            />
          </div>

          <div>
            <p className="mb-2 text-[12.5px] font-medium text-ink-2">题型</p>
            <Chips
              label="题型筛选"
              value={pickType || 'all'}
              onChange={(v) => setPickType(v === 'all' ? '' : (v as QuestionType))}
              options={typeFilters}
            />
          </div>

          {chapters.length > 0 ? (
            <div>
              <p className="mb-2 text-[12.5px] font-medium text-ink-2">章（可不选）</p>
              <select
                value={chapterId}
                onChange={(e) => setChapterId(e.target.value)}
                className="w-full rounded-ctl border border-line-strong bg-card px-3 py-2 text-[13px]"
                aria-label="选择章节"
              >
                <option value="">全部章节</option>
                {chapters.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <div>
            <div className="mb-2 flex items-center justify-between gap-2">
              <p className="text-[12.5px] font-medium text-ink-2">题量</p>
              {available > 0 ? (
                <span className="text-[11.5px] text-muted tabular-nums">
                  {available > count
                    ? `本次抽取 ${count} 题（共命中 ${available} 题）`
                    : `本次将练全部 ${available} 题`}
                </span>
              ) : null}
            </div>
            <div className="flex gap-2">
              {[5, 10, 20, 30].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setCount(n)}
                  className={`min-h-[48px] min-w-[48px] flex-1 shrink-0 whitespace-nowrap rounded-ctl border text-[13px] font-medium transition-colors ${
                    count === n
                      ? 'border-accent bg-accent-soft text-accent'
                      : 'border-line bg-card text-ink-2'
                  }`}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="mb-2 text-[12.5px] font-medium text-ink-2">模式</p>
            <Segmented
              label="练习模式"
              value={mode}
              onChange={setMode}
              options={[
                { value: 'practice', label: '练习（即时反馈）' },
                { value: 'exam', label: '考试（交卷看结果）' },
              ]}
            />
          </div>

          {emptyAvailableReason ? (
            <p
              role="status"
              className="rounded-ctl border border-warn/35 bg-warn-soft/50 px-3 py-2.5 text-[12px] leading-relaxed text-ink-2"
            >
              {emptyAvailableReason}
            </p>
          ) : null}

          {error ? (
            <p className="rounded-ctl border border-bad/30 bg-bad-soft px-3 py-2 text-[12px] text-bad">
              {error}
            </p>
          ) : null}
        </div>
      </Sheet>

      <QuestionBankManager
        open={bankManagerOpen}
        onClose={() => setBankManagerOpen(false)}
      />
    </div>
  );
}
