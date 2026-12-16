/**
 * 复习：记忆卡片 + 错题本。
 *
 * 记忆系统能力：
 * - 按每日配额（dailyNewCards / dailyReviewLimit）与「重学 → 复习 → 新卡」优先级排期；
 * - 四档按钮实时预演真实下次间隔，不再写死假天数；
 * - 同轮点「忘记」自动延后至队尾，避免原地死循环；
 * - 支持一键撤销（Undo）、按科目筛选、易忘卡（Leech）标记、卡片编辑/暂停/重置/新建，
 *   以及桌面端快捷键（Space 翻面，1-4 评分，Z 撤销）。
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';

import {
  Button,
  Card,
  EmptyState,
  PageHead,
  Segmented,
  StatusPill,
  SubjectPill,
} from '@/components/kit';
import { AtomicRuleText } from '@/components/review/AtomicRuleText';
import { SourceQuestionSheet } from '@/components/review/SourceQuestionSheet';
import { db, writeAtomically } from '@/db/db';
import { getSettings } from '@/db/repos/settings';
import { distillAtomicCardOffline, resolveCardView } from '@/domain/atomicCard';
import { isRubricScored } from '@/domain/questionKind';
import {
  buildDailyReviewQueue,
  formatIntervalDays,
  formatTimeUntil,
  isLeech,
  previewRatingIntervals,
  startOfLocalDay,
} from '@/domain/reviewQueue';
import type { Card as CardRow, Question, ReviewRating, SubjectCode, WrongItem } from '@/schemas';
import { resetWrongItemStatus, startWrongbookSession } from '@/useCases/practice';
import {
  createAtomicCardFromQuestion,
  createManualCard,
  deleteCard,
  resetCardProgress,
  setCardSuspended,
  submitCardReview,
  undoCardReview,
  updateCardContent,
  type ReviewUndoToken,
} from '@/useCases/review';
import { createSubjectiveCardsFromLatestAttempt } from '@/useCases/subjectiveCards';
import { DEFAULT_SETTINGS, SUBJECTS, SUBJECT_LABELS } from '@shared/constants';

const RATING_META: { value: ReviewRating; label: string; keyHint: string; tone: string }[] = [
  { value: 0, label: '忘记', keyHint: '1', tone: 'text-bad' },
  { value: 1, label: '困难', keyHint: '2', tone: 'text-warn' },
  { value: 2, label: '良好', keyHint: '3', tone: 'text-accent' },
  { value: 3, label: '容易', keyHint: '4', tone: 'text-good' },
];

type LibraryFilter = 'all' | 'due' | 'new' | 'leech' | 'suspended';

interface EditorDraft {
  mode: 'create' | 'edit';
  cardId?: string;
  front: string;
  back: string;
  pitfallNote: string;
  subjectId: SubjectCode | null;
}

const STATE_LABELS: Record<CardRow['state'], string> = {
  new: '新卡',
  learning: '学习中',
  review: '复习',
  relearning: '重学中',
  suspended: '已暂停',
};

export default function ReviewHub() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'mistakes' ? 'mistakes' : 'cards';

  const [flipped, setFlipped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /** 评分后先让卡片左滑淡出再换卡：150ms 动画 + 数据写入，避免"点完瞬移" */
  const [leaving, setLeaving] = useState(false);

  // 记忆系统增强状态
  const [subjectFilter, setSubjectFilter] = useState<SubjectCode | null>(null);
  const [ignoreLimits, setIgnoreLimits] = useState(false);
  const [deferredIds, setDeferredIds] = useState<string[]>([]);
  const [lastUndo, setLastUndo] = useState<ReviewUndoToken | null>(null);
  const [showLibrary, setShowLibrary] = useState(false);
  const [libraryFilter, setLibraryFilter] = useState<LibraryFilter>('all');
  const [editor, setEditor] = useState<EditorDraft | null>(null);
  const [sourceModalQuestionId, setSourceModalQuestionId] = useState<string | null>(null);

  /** 记录当前卡片展示的起始时刻，用于写入真实 elapsedMs 思考耗时。 */
  const cardShownAtRef = useRef<number>(Date.now());

  const snapshot = useLiveQuery(
    async () => {
      const now = Date.now();
      const dayStart = startOfLocalDay(now);
      const [cards, todayLogs, wrongs, settings] = await Promise.all([
        db.cards.toArray(),
        db.reviewLogs.where('reviewedAt').aboveOrEqual(dayStart).toArray(),
        db.wrongItems.toArray(),
        getSettings(),
      ]);
      return {
        now,
        cards,
        todayLogs,
        settings,
        wrongs: wrongs.filter((w) => w.status === 'open'),
        masteredItems: wrongs.filter((w) => w.status === 'mastered'),
        mastered: wrongs.filter((w) => w.status !== 'open').length,
      };
    },
    [],
    {
      now: Date.now(),
      cards: [] as CardRow[],
      todayLogs: [],
      settings: {
        scoringPolicy: DEFAULT_SETTINGS.scoringPolicy,
        dailyNewCards: DEFAULT_SETTINGS.dailyNewCards,
        dailyReviewLimit: DEFAULT_SETTINGS.dailyReviewLimit,
        masteryConsecutiveCorrect: DEFAULT_SETTINGS.masteryConsecutiveCorrect,
      },
      wrongs: [] as WrongItem[],
      masteredItems: [] as WrongItem[],
      mastered: 0,
    },
  );

  const allWrongIds = useMemo(
    () => [...snapshot.wrongs, ...snapshot.masteredItems].map((w) => w.questionId),
    [snapshot.wrongs, snapshot.masteredItems],
  );

  const wrongQuestions = useLiveQuery(
    async () => {
      if (allWrongIds.length === 0) return new Map<string, Question>();
      const rows = await db.questions.bulkGet(allWrongIds);
      return new Map(rows.filter((q): q is Question => Boolean(q)).map((q) => [q.id, q]));
    },
    [allWrongIds.join(',')],
    new Map<string, Question>(),
  );

  const { queue, stats } = useMemo(
    () =>
      buildDailyReviewQueue(snapshot.cards, snapshot.todayLogs, snapshot.settings, snapshot.now, {
        subjectId: subjectFilter,
        ignoreLimits,
        deferredCardIds: deferredIds,
      }),
    [snapshot.cards, snapshot.todayLogs, snapshot.settings, snapshot.now, subjectFilter, ignoreLimits, deferredIds],
  );

  const current = queue[0] ?? null;

  const previews = useMemo(
    () => (current ? previewRatingIntervals(current, snapshot.now) : null),
    [current, snapshot.now],
  );

  // 有卡片的科目列表，用于顶部科目筛选条
  const availableSubjects = useMemo(() => {
    const counts = new Map<SubjectCode, number>();
    for (const c of snapshot.cards) {
      if (c.state === 'suspended' || !c.subjectId) continue;
      counts.set(c.subjectId, (counts.get(c.subjectId) ?? 0) + 1);
    }
    return SUBJECTS.filter((s) => (counts.get(s.code) ?? 0) > 0).map((s) => ({
      code: s.code,
      label: s.name,
      count: counts.get(s.code) ?? 0,
    }));
  }, [snapshot.cards]);

  // 卡片库管理列表
  const libraryCards = useMemo(() => {
    const now = snapshot.now;
    return snapshot.cards
      .filter((c) => {
        if (subjectFilter && c.subjectId !== subjectFilter) return false;
        if (libraryFilter === 'due') return c.state !== 'suspended' && c.dueAt <= now;
        if (libraryFilter === 'new') return c.state === 'new';
        if (libraryFilter === 'leech') return c.state !== 'suspended' && isLeech(c);
        if (libraryFilter === 'suspended') return c.state === 'suspended';
        return true;
      })
      .sort((a, b) => {
        if (a.state === 'suspended' && b.state !== 'suspended') return 1;
        if (a.state !== 'suspended' && b.state === 'suspended') return -1;
        return a.dueAt - b.dueAt;
      });
  }, [snapshot.cards, snapshot.now, subjectFilter, libraryFilter]);

  // 换卡时回到正面并重置思考计时器
  useEffect(() => {
    setFlipped(false);
    cardShownAtRef.current = Date.now();
  }, [current?.id]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 2600);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const rate = useCallback(
    async (rating: ReviewRating) => {
      if (!current || busy) return;
      setBusy(true);
      setLeaving(true);
      await new Promise((resolve) => window.setTimeout(resolve, 150));
      const now = Date.now();
      const elapsedMs = Math.max(0, now - cardShownAtRef.current);
      try {
        const result = await submitCardReview({ card: current, rating, elapsedMs, now });
        setLastUndo(result.undo);
        setDeferredIds((prev) => {
          const without = prev.filter((id) => id !== current.id);
          return rating === 0 ? [...without, current.id] : without;
        });
        setFlipped(false);
        setLeaving(false);
      } finally {
        setBusy(false);
      }
    },
    [busy, current],
  );

  const handleUndo = useCallback(async () => {
    if (!lastUndo || busy) return;
    setBusy(true);
    try {
      await undoCardReview(lastUndo);
      setDeferredIds((prev) => prev.filter((id) => id !== lastUndo.prevCard.id));
      setLastUndo(null);
      setNotice('已撤销上次评分');
    } finally {
      setBusy(false);
    }
  }, [busy, lastUndo]);

  // 桌面端快捷键：Space 翻面，1/2/3/4 评分，Z 撤销
  useEffect(() => {
    if (tab !== 'cards' || showLibrary || editor) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.code === 'Space' && current && !flipped) {
        e.preventDefault();
        setFlipped(true);
        return;
      }
      if (flipped && current && !busy) {
        if (e.key === '1') void rate(0);
        else if (e.key === '2') void rate(1);
        else if (e.key === '3') void rate(2);
        else if (e.key === '4') void rate(3);
      }
      if ((e.key === 'z' || e.key === 'Z') && lastUndo && !busy) {
        e.preventDefault();
        void handleUndo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [tab, showLibrary, editor, current, flipped, busy, rate, lastUndo, handleUndo]);

  /** 待消错题一键提炼原子化知识卡片：废弃“照抄题干+选项”，改用最小信息原则结构化制卡。 */
  async function buildCardsFromWrong() {
    setBusy(true);
    try {
      const existing = await db.cards.toArray();
      const taken = new Set(
        existing
          .map((c) => c.sourceQuestionId ?? (c.refType === 'question' ? c.refId : null))
          .filter((id): id is string => Boolean(id)),
      );
      const now = Date.now();
      const rows: CardRow[] = [];
      for (const w of snapshot.wrongs) {
        if (taken.has(w.questionId)) continue;
        const q = wrongQuestions.get(w.questionId);
        if (!q) continue;
        taken.add(w.questionId);
        const draft = distillAtomicCardOffline(q);
        rows.push({
          id: `cd_q_${q.id}`,
          refType: 'question',
          refId: q.id,
          subjectId: q.subjectId,
          front: draft.frontTitle,
          back: draft.backRule,
          frontTitle: draft.frontTitle,
          backRule: draft.backRule,
          pitfallNote: draft.pitfallNote,
          sourceQuestionId: q.id,
          tags: draft.tags,
          state: 'new',
          dueAt: now,
          intervalDays: 0,
          ease: 2.5,
          reps: 0,
          lapses: 0,
          lastReviewedAt: null,
          suspendedReason: '',
          createdAt: now,
          updatedAt: now,
        });
      }
      if (rows.length > 0) {
        await writeAtomically(['cards'], async () => {
          await db.cards.bulkPut(rows);
        });
        setNotice(`已提炼 ${rows.length} 张原子化记忆卡`);
      } else {
        setNotice('这些错题都已经提炼过记忆卡了');
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleStartWrongbook() {
    setBusy(true);
    try {
      const { session } = await startWrongbookSession(
        snapshot.settings.scoringPolicy ?? DEFAULT_SETTINGS.scoringPolicy,
      );
      navigate(`/practice/session/${session.id}`);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleDistillSingleWrong(q: Question) {
    setBusy(true);
    try {
      const res = await createAtomicCardFromQuestion({ question: q });
      setNotice(res.created ? '已提炼为原子化记忆卡' : '该题已有记忆卡，保留原进度');
    } finally {
      setBusy(false);
    }
  }

  async function handleResetWrongStatus(wrongItemId: string) {
    setBusy(true);
    try {
      await resetWrongItemStatus(wrongItemId);
      setNotice('已重置为待攻克，重新加入错题重刷池');
    } finally {
      setBusy(false);
    }
  }

  /** 主观题错题按最近一次采分点自评结果，将缺失段落精准制卡（幂等去重）。 */
  async function handleBuildSubjectiveWrongCards(q: Question) {
    setBusy(true);
    try {
      const res = await createSubjectiveCardsFromLatestAttempt(q);
      setNotice(res.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSuspendCurrent() {
    if (!current || busy) return;
    setBusy(true);
    try {
      await setCardSuspended(current.id, true, '复习时手动暂停');
      setNotice('已暂停该卡片，可在「卡片库」随时恢复');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveEditor() {
    if (!editor || busy) return;
    if (!editor.front.trim()) {
      setNotice('卡片正面不能为空');
      return;
    }
    setBusy(true);
    try {
      if (editor.mode === 'create') {
        await createManualCard({
          front: editor.front,
          back: editor.back,
          pitfallNote: editor.pitfallNote,
          subjectId: editor.subjectId,
        });
        setNotice('已新建记忆卡片');
      } else if (editor.cardId) {
        await updateCardContent({
          cardId: editor.cardId,
          front: editor.front,
          back: editor.back,
          pitfallNote: editor.pitfallNote,
          subjectId: editor.subjectId,
        });
        setNotice('卡片内容已更新');
      }
      setEditor(null);
    } finally {
      setBusy(false);
    }
  }

  const totalCards = snapshot.cards.length;
  const suspendedCount = snapshot.cards.filter((c) => c.state === 'suspended').length;
  const masteryTarget = snapshot.settings.masteryConsecutiveCorrect || 3;

  return (
    <div className="space-y-4 lm-fade-in">
      <PageHead
        title="复习中心"
        actions={
          <Segmented
            label="复习类型"
            value={tab}
            onChange={(next) => setParams(next === 'mistakes' ? { tab: 'mistakes' } : {}, { replace: true })}
            options={[
              { value: 'cards', label: '记忆卡片' },
              { value: 'mistakes', label: `错题本 (${snapshot.wrongs.length})` },
            ]}
          />
        }
      />

      {/* 顶部三格数据 + 队列构成 */}
      <Card className="px-3 py-3">
        <div className="grid grid-cols-3 divide-x divide-surface-3 text-center">
          <div>
            <div className="text-lg font-bold text-accent tabular-nums">{stats.dueNow}</div>
            <div className="text-[11px] text-muted">今日待学</div>
          </div>
          <div>
            <div className="text-lg font-bold text-ink tabular-nums">{stats.reviewedToday}</div>
            <div className="text-[11px] text-muted">今日已学</div>
          </div>
          <div>
            <div className="text-lg font-bold text-ink tabular-nums">{totalCards}</div>
            <div className="text-[11px] text-muted">卡片总数</div>
          </div>
        </div>
        {tab === 'cards' && stats.reviewedToday + stats.dueNow > 0 ? (() => {
          const totalTarget = stats.reviewedToday + stats.dueNow;
          const pct = Math.min(100, Math.round((stats.reviewedToday / totalTarget) * 100));
          return (
            <div className="mt-2.5 flex items-center gap-2 px-1">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-3">
                <div
                  className="h-full rounded-full bg-accent transition-[width] duration-300"
                  style={{ width: `${pct}%` }}
                />
              </div>
              <span className="text-[10.5px] text-faint tabular-nums">{pct}%</span>
            </div>
          );
        })() : null}
        {tab === 'cards' && totalCards > 0 ? (
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-surface-2 pt-2 text-[11px] text-muted">
            <span className="tabular-nums">
              重学 {stats.relearningCount} · 复习 {stats.reviewCount} · 新卡 {stats.newCount}
              {stats.leechCount > 0 ? ` · 易忘 ${stats.leechCount}` : ''}
            </span>
            <span className="tabular-nums text-faint">
              新卡配额 {stats.newToday}/{snapshot.settings.dailyNewCards}
            </span>
          </div>
        ) : null}
      </Card>

      {tab === 'cards' ? (
        <div className="space-y-3">
          {/* 工具栏：科目筛选 + 卡片库/新建/撤销 */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSubjectFilter(null)}
                className={`rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                  subjectFilter === null
                    ? 'bg-accent text-on-accent'
                    : 'border border-line bg-card text-muted hover:text-ink'
                }`}
              >
                全部
              </button>
              {availableSubjects.map((s) => (
                <button
                  key={s.code}
                  type="button"
                  onClick={() => setSubjectFilter(subjectFilter === s.code ? null : s.code)}
                  className={`rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                    subjectFilter === s.code
                      ? 'bg-accent text-on-accent'
                      : 'border border-line bg-card text-muted hover:text-ink'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              {lastUndo && !showLibrary ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleUndo()}
                  className="rounded-ctl border border-line bg-card px-2.5 py-1 text-[11.5px] font-medium text-accent hover:border-accent/50 disabled:opacity-50"
                >
                  撤销
                </button>
              ) : null}
              <button
                type="button"
                onClick={() =>
                  setEditor({
                    mode: 'create',
                    front: '',
                    back: '',
                    pitfallNote: '',
                    subjectId: subjectFilter,
                  })
                }
                className="rounded-ctl border border-line bg-card px-2.5 py-1 text-[11.5px] font-medium text-ink-2 hover:border-accent/50"
              >
                + 新建卡
              </button>
              <button
                type="button"
                onClick={() => setShowLibrary((v) => !v)}
                className={`rounded-ctl border px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                  showLibrary
                    ? 'border-accent bg-accent-soft text-accent'
                    : 'border-line bg-card text-ink-2 hover:border-accent/50'
                }`}
              >
                {showLibrary ? '返回复习' : `卡片库 (${totalCards})`}
              </button>
            </div>
          </div>

          {/* 新建 / 编辑卡片内联面板 */}
          {editor ? (
            <Card className="space-y-3 border-accent/30 p-4">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-semibold text-ink">
                  {editor.mode === 'create' ? '新建记忆卡片' : '编辑记忆卡片'}
                </span>
                <button
                  type="button"
                  onClick={() => setEditor(null)}
                  className="text-[11.5px] text-faint hover:text-ink"
                >
                  取消
                </button>
              </div>
              <label className="block text-[12px]">
                <span className="text-muted">科目</span>
                <select
                  value={editor.subjectId ?? ''}
                  onChange={(e) =>
                    setEditor({
                      ...editor,
                      subjectId: (e.target.value || null) as SubjectCode | null,
                    })
                  }
                  className="mt-1 w-full rounded-ctl border border-line bg-surface px-2.5 py-1.5 text-[12.5px] text-ink"
                >
                  <option value="">不限科目</option>
                  {SUBJECTS.map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-[12px]">
                <span className="text-muted">正面设问（控制在 50 字以内，精准提问考点）</span>
                <textarea
                  rows={2}
                  value={editor.front}
                  onChange={(e) => setEditor({ ...editor, front: e.target.value })}
                  placeholder="例如：表见代理与狭义无权代理在法律后果上的核心区别是什么？"
                  className="mt-1 w-full rounded-ctl border border-line bg-surface px-2.5 py-2 text-[13px] text-ink"
                />
              </label>
              <label className="block text-[12px]">
                <span className="text-muted">背面核心规范（分点列出要件与法条，关键词可用【】加粗）</span>
                <textarea
                  rows={4}
                  value={editor.back}
                  onChange={(e) => setEditor({ ...editor, back: e.target.value })}
                  placeholder="1. 【表见代理】有效，由被代理人直接承担法律后果；2. 【狭义无权代理】效力待定…"
                  className="mt-1 w-full rounded-ctl border border-line bg-surface px-2.5 py-2 text-[13px] text-ink"
                />
              </label>
              <label className="block text-[12px]">
                <span className="text-muted">易错点 / 踩坑提示（可选，1-2 句话）</span>
                <input
                  type="text"
                  value={editor.pitfallNote}
                  onChange={(e) => setEditor({ ...editor, pitfallNote: e.target.value })}
                  placeholder="例如：注意区分相对人是否善意且无过失。"
                  className="mt-1 w-full rounded-ctl border border-line bg-surface px-2.5 py-1.5 text-[12.5px] text-ink"
                />
              </label>
              <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={() => setEditor(null)}>
                  取消
                </Button>
                <Button onClick={() => void handleSaveEditor()} disabled={busy}>
                  保存卡片
                </Button>
              </div>
            </Card>
          ) : null}

          {showLibrary ? (
            /* 卡片库管理视图 */
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    ['all', `全部 (${totalCards})`],
                    ['due', '待复习'],
                    ['new', '新卡'],
                    ['leech', `易忘 (${stats.leechCount})`],
                    ['suspended', `已暂停 (${suspendedCount})`],
                  ] as [LibraryFilter, string][]
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setLibraryFilter(key)}
                    className={`rounded-ctl px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                      libraryFilter === key
                        ? 'bg-accent-soft text-accent'
                        : 'bg-surface-2 text-muted hover:text-ink'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {libraryCards.length === 0 ? (
                <EmptyState
                  icon="brain"
                  title="该筛选下没有卡片"
                  body="可以切换筛选条件，或点右上角「+ 新建卡」手动创建。"
                />
              ) : (
                <div className="space-y-2.5">
                  {libraryCards.map((c) => (
                    <Card key={c.id} className="space-y-2 p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <SubjectPill name={SUBJECT_LABELS[c.subjectId ?? ''] ?? '自定义'} />
                          <span className="text-[11px] text-muted">{STATE_LABELS[c.state]}</span>
                          {isLeech(c) ? <StatusPill tone="bad">易忘 ×{c.lapses}</StatusPill> : null}
                        </div>
                        <span className="text-[11px] text-faint lm-mono">
                          {c.state === 'suspended'
                            ? '已暂停'
                            : c.dueAt <= snapshot.now
                              ? '已到期'
                              : formatTimeUntil(c.dueAt, snapshot.now)}
                          {' · '}间隔 {formatIntervalDays(c.intervalDays)}
                        </span>
                      </div>
                      <p className="lm-prose line-clamp-2 text-[13px] font-medium text-ink">
                        {resolveCardView(c).title}
                      </p>
                      <div className="flex flex-wrap items-center gap-3 border-t border-surface-2 pt-2 text-[11.5px]">
                        <button
                          type="button"
                          onClick={() => {
                            const view = resolveCardView(c);
                            setEditor({
                              mode: 'edit',
                              cardId: c.id,
                              front: view.title,
                              back: view.rule,
                              pitfallNote: view.pitfall,
                              subjectId: c.subjectId,
                            });
                          }}
                          className="font-medium text-accent"
                        >
                          编辑
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void setCardSuspended(c.id, c.state !== 'suspended').then(() =>
                              setNotice(c.state === 'suspended' ? '已恢复卡片' : '已暂停卡片'),
                            )
                          }
                          className="text-muted hover:text-ink"
                        >
                          {c.state === 'suspended' ? '恢复' : '暂停'}
                        </button>
                        {c.reps > 0 || c.lapses > 0 ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void resetCardProgress(c.id).then(() => setNotice('已重置为新卡'))
                            }
                            className="text-muted hover:text-ink"
                          >
                            重置进度
                          </button>
                        ) : null}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void deleteCard(c.id).then(() => setNotice('已删除卡片'))
                          }
                          className="ml-auto text-bad/80 hover:text-bad"
                        >
                          删除
                        </button>
                      </div>
                    </Card>
                  ))}
                </div>
              )}
            </div>
          ) : current && previews ? (
            /* 正在复习卡片 */
            <div className="space-y-3">
              <div
                key={current.id}
                className={`lm-flip lm-card-in ${leaving ? 'pointer-events-none lm-card-out' : ''}`}
              >
                <div className="lm-flip-inner min-h-[248px]" data-flipped={flipped}>
                  <button
                    type="button"
                    onClick={() => setFlipped(true)}
                    className={`lm-card lm-flip-face flex min-h-[248px] w-full flex-col justify-between p-5 text-left ${
                      flipped ? 'opacity-0' : ''
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <SubjectPill name={SUBJECT_LABELS[current.subjectId ?? ''] ?? '题目'} />
                        <span className="text-[11.5px] text-muted">
                          {current.state === 'relearning'
                            ? '重学中'
                            : current.state === 'new'
                              ? '新卡'
                              : `第 ${current.reps + 1} 次`}
                        </span>
                        {isLeech(current) ? (
                          <StatusPill tone="bad">易忘 ×{current.lapses}</StatusPill>
                        ) : null}
                      </div>
                      <span className="text-[11px] text-faint lm-mono">
                        ease {current.ease.toFixed(1)}
                      </span>
                    </div>
                    <p className="lm-prose py-4 text-center font-display text-[17px] leading-relaxed font-bold text-ink">
                      {resolveCardView(current).title}
                    </p>
                    <p className="text-center text-[11.5px] text-faint">点击或按空格查看核心规范</p>
                  </button>

                  {(() => {
                    const view = resolveCardView(current);
                    return (
                      <div
                        className={`lm-card lm-flip-face flex min-h-[248px] flex-col justify-between gap-3 overflow-y-auto border-accent/25 p-5 ${
                          flipped ? '' : 'pointer-events-none opacity-0'
                        }`}
                        data-face="back"
                      >
                        <div className="space-y-3">
                          <div className="flex items-center justify-between border-b border-surface-2 pb-2">
                            <span className="text-[11.5px] font-semibold text-accent">核心规则与法条</span>
                            <div className="flex items-center gap-3 text-[11px]">
                              <button
                                type="button"
                                onClick={() =>
                                  setEditor({
                                    mode: 'edit',
                                    cardId: current.id,
                                    front: view.title,
                                    back: view.rule,
                                    pitfallNote: view.pitfall,
                                    subjectId: current.subjectId,
                                  })
                                }
                                className="text-muted hover:text-accent"
                              >
                                编辑
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleSuspendCurrent()}
                                className="text-muted hover:text-bad"
                              >
                                暂停
                              </button>
                              <button
                                type="button"
                                onClick={() => setFlipped(false)}
                                className="text-faint hover:text-ink"
                              >
                                翻回正面
                              </button>
                            </div>
                          </div>

                          <AtomicRuleText text={view.rule} />

                          {view.pitfall ? (
                            <div className="rounded-ctl border border-warn/35 bg-warn-soft px-3 py-2 text-[12px] leading-relaxed text-ink-2">
                              <span className="mr-1.5 font-semibold text-warn">踩坑提示：</span>
                              <span>{view.pitfall}</span>
                            </div>
                          ) : null}

                          {view.tags.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                              {view.tags.map((t) => (
                                <span
                                  key={t}
                                  className="rounded-full bg-surface-2 px-2 py-0.5 text-[10.5px] text-muted"
                                >
                                  #{t}
                                </span>
                              ))}
                            </div>
                          ) : null}
                        </div>

                        {view.sourceQuestionId ? (
                          <div className="border-t border-surface-2 pt-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => setSourceModalQuestionId(view.sourceQuestionId)}
                              className="inline-flex items-center gap-1 rounded-ctl border border-line bg-surface px-2.5 py-1 text-[11.5px] font-medium text-muted transition-colors hover:border-accent/50 hover:text-accent"
                            >
                              查看关联原题 →
                            </button>
                          </div>
                        ) : null}
                      </div>
                    );
                  })()}
                </div>
              </div>

              {/* 四档评分：实时显示 scheduler.next 推演的真实间隔 */}
              <div className="grid grid-cols-4 gap-2">
                {RATING_META.map((r) => (
                  <button
                    key={r.value}
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (!flipped) {
                        setFlipped(true);
                        return;
                      }
                      void rate(r.value);
                    }}
                    className="rounded-ctl border border-line bg-card py-2 text-center transition-colors hover:border-accent/50 disabled:opacity-50"
                  >
                    <div className={`text-[12px] font-semibold ${r.tone}`}>{r.label}</div>
                    <div className="text-[10px] text-faint">{previews[r.value].label}</div>
                  </button>
                ))}
              </div>

              <div className="flex items-center justify-between text-[11.5px] text-faint">
                <span>
                  {queue.length > 1 ? `队列里还有 ${queue.length - 1} 张待学卡片` : '这是本轮最后一张'}
                </span>
                <span className="hidden sm:inline">Space 翻面 · 1-4 评分 · Z 撤销</span>
              </div>
            </div>
          ) : stats.hitDailyLimit ? (
            /* 触发每日配额上限，提供主动突破上限继续学 */
            <EmptyState
              icon="brain"
              title="今日记忆配额已完成"
              body={`今天已复习 ${stats.reviewedToday} 次（新卡 ${stats.newToday}/${snapshot.settings.dailyNewCards}）。库里还有 ${stats.totalDueIgnoringLimits} 张到期卡，建议留到明天或按需加练。`}
              action={
                <Button onClick={() => setIgnoreLimits(true)}>突破今日上限继续学</Button>
              }
            />
          ) : (
            <EmptyState
              icon="brain"
              title={totalCards === 0 ? '还没有记忆卡片' : '今天没有到期卡片'}
              body={
                totalCards === 0
                  ? '刷题答错的题可以一键制卡，或点上方「+ 新建卡」自建口诀卡；系统会按 SM-2 间隔记忆安排复习。'
                  : stats.nextDueAt
                    ? `全部已清零。下一张卡将在 ${formatTimeUntil(stats.nextDueAt, snapshot.now)}到期。`
                    : '当前筛选下没有待复习卡片，可以切换科目或先去消几道错题。'
              }
              action={
                snapshot.wrongs.length > 0 ? (
                  <Button onClick={buildCardsFromWrong} disabled={busy}>
                    从 {snapshot.wrongs.length} 道错题生成卡片
                  </Button>
                ) : (
                  <Button onClick={() => navigate('/practice')}>去刷一组题</Button>
                )
              }
            />
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {snapshot.wrongs.length === 0 ? (
            <EmptyState
              icon="wrong"
              title="错题本是空的"
              body="练一组题，答错的题目会自动进来；连续答对到上限会自动转为「已掌握」。"
              action={<Button onClick={() => navigate('/practice')}>去刷一组题</Button>}
            />
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11.5px] text-faint">
                  待攻克 {snapshot.wrongs.length} · 已攻克 {snapshot.mastered}
                </span>
                <div className="flex items-center gap-2">
                  <Button onClick={() => void handleStartWrongbook()} disabled={busy}>
                    错题重刷（乱序）
                  </Button>
                  <Button variant="ghost" onClick={buildCardsFromWrong} disabled={busy}>
                    一键提炼记忆卡
                  </Button>
                </div>
              </div>
              {snapshot.wrongs.map((w) => {
                const q = wrongQuestions.get(w.questionId);
                return (
                  <Card key={w.id} className="space-y-2.5 p-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <SubjectPill name={SUBJECT_LABELS[w.subjectId ?? ''] ?? '题目'} />
                        <span className="text-[11.5px] text-muted lm-mono">
                          错 {w.wrongCount} 次 · 连对 {w.consecutiveCorrect}/{masteryTarget}
                        </span>
                      </div>
                      <StatusPill tone="bad">待攻克</StatusPill>
                    </div>
                    <p className="lm-prose line-clamp-2 text-[13px] leading-relaxed font-medium text-ink">
                      {q?.stem ?? '（题目已被删除）'}
                    </p>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-surface-2 pt-2">
                      <div className="flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          onClick={() => navigate(`/bank/q/${w.questionId}`)}
                          className="text-[12px] font-semibold text-accent"
                        >
                          查看原题 →
                        </button>
                        {q && !isRubricScored(q.type) ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDistillSingleWrong(q)}
                            className="rounded border border-accent/40 bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent transition-colors hover:border-accent disabled:opacity-45"
                          >
                            提炼为记忆卡
                          </button>
                        ) : null}
                        {q && isRubricScored(q.type) && q.rubric ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleBuildSubjectiveWrongCards(q)}
                            className="rounded border border-accent/40 bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent transition-colors hover:border-accent disabled:opacity-45"
                          >
                            将缺失段落制卡
                          </button>
                        ) : null}
                      </div>
                      <span className="text-[11px] text-faint">连对 {masteryTarget} 次自动移出</span>
                    </div>
                  </Card>
                );
              })}

              {snapshot.masteredItems.length > 0 ? (
                <details className="rounded-card border border-line bg-surface-2/30 p-3.5">
                  <summary className="cursor-pointer text-[12.5px] font-medium text-muted select-none">
                    已攻克错题（{snapshot.masteredItems.length} 题，支持手动重置）
                  </summary>
                  <div className="mt-3 space-y-2">
                    {snapshot.masteredItems.map((w) => {
                      const q = wrongQuestions.get(w.questionId);
                      return (
                        <div
                          key={w.id}
                          className="flex items-center justify-between gap-3 rounded-ctl border border-line bg-card px-3 py-2"
                        >
                          <p className="min-w-0 flex-1 truncate text-[12px] text-ink-2">
                            {q?.stem ?? w.questionId}
                          </p>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleResetWrongStatus(w.id)}
                            className="shrink-0 text-[11.5px] font-medium text-accent hover:underline disabled:opacity-50"
                          >
                            重置为待攻克
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </details>
              ) : null}
            </>
          )}
        </div>
      )}

      <SourceQuestionSheet
        questionId={sourceModalQuestionId}
        onClose={() => setSourceModalQuestionId(null)}
      />

      {notice ? (
        <p className="lm-toast" role="status">
          {notice}
        </p>
      ) : null}
    </div>
  );
}
