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
import { StatuteDrawer } from '@/components/question/StatuteDrawer';
import { AtomicRuleText } from '@/components/review/AtomicRuleText';
import { ClozeText, ContrastNoteBox } from '@/components/review/ClozeText';
import { LegacyRefactorSheet } from '@/components/review/LegacyRefactorSheet';
import { SourceQuestionSheet } from '@/components/review/SourceQuestionSheet';
import { db, writeAtomically } from '@/db/db';
import {
  listQuestionBanksWithStats,
  resolveQuestionBankId,
  type QuestionBankSummary,
} from '@/db/repos/questionBanks';
import { getSettings } from '@/db/repos/settings';
import {
  distillAtomicCardOffline,
  resolveCardView,
  shouldRecommendAiDistill,
} from '@/domain/atomicCard';
import { hasClozeSyntax, stripClozeMarkers, type CardType } from '@/domain/cloze';
import { BUILT_IN_CLOZE_PERIOD_SEEDS } from '@/domain/clozeSeeds';
import { haptic } from '@/domain/haptic';
import { isTypingInEditable } from '@/domain/keyboard';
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
  importBuiltInClozeCards,
  resetCardProgress,
  revertLegacyCardRefactor,
  setCardSuspended,
  submitCardReview,
  toggleCardFavorite,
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

type LibraryFilter = 'all' | 'cloze' | 'due' | 'new' | 'leech' | 'suspended';

interface EditorDraft {
  mode: 'create' | 'edit';
  cardId?: string;
  cardType: CardType;
  front: string;
  back: string;
  contrastNote: string;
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
  /** 遮字卡单空位已揭晓集合 */
  const [revealedBlanks, setRevealedBlanks] = useState<number[]>([]);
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
  const [statuteOpen, setStatuteOpen] = useState(false);
  const [refactorSheetOpen, setRefactorSheetOpen] = useState(false);
  const [wrongTab, setWrongTab] = useState<'open' | 'mastered'>('open');
  const [wrongSubjectFilter, setWrongSubjectFilter] = useState<SubjectCode | ''>('');
  const [wrongBankFilter, setWrongBankFilter] = useState('');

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

  const localBanks = useLiveQuery(
    () => listQuestionBanksWithStats(),
    [],
    [] as QuestionBankSummary[],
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

  const currentLinkedQuestionId = current ? resolveCardView(current).sourceQuestionId : null;
  const currentSourceQuestionExists = useLiveQuery(
    async () => {
      if (!currentLinkedQuestionId) return false;
      const row = await db.questions.get(currentLinkedQuestionId);
      return Boolean(row);
    },
    [currentLinkedQuestionId],
    false,
  );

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

  const legacyRefactorCards = useMemo(
    () => snapshot.cards.filter((c) => resolveCardView(c).needsRefactor),
    [snapshot.cards],
  );

  // 卡片库管理列表
  const libraryCards = useMemo(() => {
    const now = snapshot.now;
    return snapshot.cards
      .filter((c) => {
        if (subjectFilter && c.subjectId !== subjectFilter) return false;
        if (libraryFilter === 'cloze') return c.cardType === 'cloze';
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

  const builtInClozeExistingCount = useMemo(() => {
    const seedIds = new Set(BUILT_IN_CLOZE_PERIOD_SEEDS.map((s) => s.id));
    return snapshot.cards.filter((c) => seedIds.has(c.id)).length;
  }, [snapshot.cards]);

  const clozeTotalCount = useMemo(
    () => snapshot.cards.filter((c) => c.cardType === 'cloze').length,
    [snapshot.cards],
  );

  // 换卡时回到正面、清空局部揭晓状态并重置思考计时器
  useEffect(() => {
    setFlipped(false);
    setRevealedBlanks([]);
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

  const handleToggleFavoriteCurrent = useCallback(async () => {
    if (!current || busy) return;
    const favored = await toggleCardFavorite(current.id);
    setNotice(favored ? '已收藏当前记忆卡' : '已取消收藏');
  }, [busy, current]);

  const handleDeferCurrent = useCallback(() => {
    if (!current || queue.length <= 1) return;
    setDeferredIds((prev) => [...prev.filter((id) => id !== current.id), current.id]);
    setNotice('已暂移到本轮队尾，切换下一张');
  }, [current, queue.length]);

  // 桌面端全局快捷键：Space/Enter 翻面或揭晓遮字，1-4 评分，S 收藏，C 查法条，←/→ 切卡，Z 撤销
  useEffect(() => {
    if (tab !== 'cards' || showLibrary || editor) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingInEditable(e)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const upper = e.key.toUpperCase();
      if (upper === 'C') {
        e.preventDefault();
        setStatuteOpen((v) => !v);
        return;
      }
      if (statuteOpen || sourceModalQuestionId) return;

      if (upper === 'S' && current) {
        e.preventDefault();
        void handleToggleFavoriteCurrent();
        return;
      }
      if (e.key === 'ArrowRight' && current && queue.length > 1) {
        e.preventDefault();
        handleDeferCurrent();
        return;
      }
      if (e.key === 'ArrowLeft' && lastUndo && !busy) {
        e.preventDefault();
        void handleUndo();
        return;
      }
      if ((e.code === 'Space' || e.key === 'Enter') && current && !flipped) {
        e.preventDefault();
        setFlipped(true);
        return;
      }
      if (flipped && current && !busy) {
        if (e.key === '1') {
          e.preventDefault();
          void rate(0);
        } else if (e.key === '2') {
          e.preventDefault();
          void rate(1);
        } else if (e.key === '3') {
          e.preventDefault();
          void rate(2);
        } else if (e.key === '4') {
          e.preventDefault();
          void rate(3);
        }
      }
      if (upper === 'Z' && lastUndo && !busy) {
        e.preventDefault();
        void handleUndo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    tab,
    showLibrary,
    editor,
    statuteOpen,
    sourceModalQuestionId,
    current,
    queue.length,
    flipped,
    busy,
    rate,
    lastUndo,
    handleUndo,
    handleToggleFavoriteCurrent,
    handleDeferCurrent,
  ]);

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
        {
          ...(wrongSubjectFilter ? { subjectId: wrongSubjectFilter } : {}),
          ...(wrongBankFilter ? { bankId: wrongBankFilter } : {}),
        },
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

  async function handleImportBuiltInCloze() {
    setBusy(true);
    try {
      const res = await importBuiltInClozeCards();
      setNotice(
        res.created > 0
          ? `已导入 ${res.created} 组高频法定期间遮字卡（共 ${res.total} 组）`
          : `全部 ${res.total} 组内置高频期间遮字卡已在库中`,
      );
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
    if (editor.cardType === 'cloze' && !hasClozeSyntax(editor.front)) {
      setNotice('遮字卡正面请用 {{...}} 包裹需要遮挡的期间或数字');
      return;
    }
    setBusy(true);
    try {
      if (editor.mode === 'create') {
        await createManualCard({
          front: editor.front,
          back: editor.back,
          cardType: editor.cardType,
          contrastNote: editor.contrastNote,
          pitfallNote: editor.pitfallNote,
          subjectId: editor.subjectId,
        });
        setNotice(editor.cardType === 'cloze' ? '已新建遮字记忆卡' : '已新建记忆卡片');
      } else if (editor.cardId) {
        await updateCardContent({
          cardId: editor.cardId,
          front: editor.front,
          back: editor.back,
          cardType: editor.cardType,
          contrastNote: editor.contrastNote,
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
  const masteryTarget =
    snapshot.settings.masteryConsecutiveCorrect || DEFAULT_SETTINGS.masteryConsecutiveCorrect;

  const wrongSubjectOptions = useMemo(() => {
    const ids = new Set(
      [...snapshot.wrongs, ...snapshot.masteredItems].map((w) => w.subjectId).filter(Boolean),
    );
    return SUBJECTS.filter((s) => ids.has(s.code));
  }, [snapshot.wrongs, snapshot.masteredItems]);

  const wrongBankOptions = useMemo(() => {
    const ids = new Set<string>();
    for (const w of [...snapshot.wrongs, ...snapshot.masteredItems]) {
      const q = wrongQuestions.get(w.questionId);
      if (q) ids.add(resolveQuestionBankId(q));
    }
    return localBanks.filter((b) => ids.has(b.id));
  }, [snapshot.wrongs, snapshot.masteredItems, wrongQuestions, localBanks]);

  const filteredOpenWrongs = useMemo(
    () =>
      snapshot.wrongs.filter((w) => {
        if (wrongSubjectFilter && w.subjectId !== wrongSubjectFilter) return false;
        if (wrongBankFilter) {
          const q = wrongQuestions.get(w.questionId);
          if (!q || resolveQuestionBankId(q) !== wrongBankFilter) return false;
        }
        return true;
      }),
    [snapshot.wrongs, wrongSubjectFilter, wrongBankFilter, wrongQuestions],
  );

  const filteredMasteredWrongs = useMemo(
    () =>
      snapshot.masteredItems.filter((w) => {
        if (wrongSubjectFilter && w.subjectId !== wrongSubjectFilter) return false;
        if (wrongBankFilter) {
          const q = wrongQuestions.get(w.questionId);
          if (!q || resolveQuestionBankId(q) !== wrongBankFilter) return false;
        }
        return true;
      }),
    [snapshot.masteredItems, wrongSubjectFilter, wrongBankFilter, wrongQuestions],
  );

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

            <div className="flex flex-wrap items-center gap-1.5">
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
              {legacyRefactorCards.length > 0 ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setRefactorSheetOpen(true)}
                  className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-ctl border border-warn/45 bg-warn-soft px-3 text-[11.5px] font-medium text-warn hover:border-warn disabled:opacity-50"
                >
                  重构待清洗旧卡（{legacyRefactorCards.length} 张）
                </button>
              ) : null}
              {builtInClozeExistingCount < BUILT_IN_CLOZE_PERIOD_SEEDS.length ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleImportBuiltInCloze()}
                  className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-ctl border border-accent/40 bg-accent-soft px-3 text-[11.5px] font-medium text-accent hover:border-accent disabled:opacity-50"
                >
                  导入高频法定期间种子卡（可选）
                </button>
              ) : null}
              <button
                type="button"
                onClick={() =>
                  setEditor({
                    mode: 'create',
                    cardType: 'standard',
                    front: '',
                    back: '',
                    contrastNote: '',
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
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[12px] text-muted">卡片类型</span>
                <div className="lm-seg" role="tablist" aria-label="卡片类型">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={editor.cardType === 'standard'}
                    onClick={() => setEditor({ ...editor, cardType: 'standard' })}
                  >
                    标准问答卡
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={editor.cardType === 'cloze'}
                    onClick={() => setEditor({ ...editor, cardType: 'cloze' })}
                  >
                    期间遮字卡 (Cloze)
                  </button>
                </div>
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
                <span className="text-muted">
                  {editor.cardType === 'cloze'
                    ? '遮字正文（用 {{...}} 包裹期间、数字或关键要件）'
                    : '正面设问（控制在 50 字以内，精准提问考点）'}
                </span>
                <textarea
                  rows={editor.cardType === 'cloze' ? 3 : 2}
                  value={editor.front}
                  onChange={(e) => setEditor({ ...editor, front: e.target.value })}
                  placeholder={
                    editor.cardType === 'cloze'
                      ? '例如：民事诉讼中，当事人不服第一审判决的，有权在判决书送达之日起 {{15日}} 内提起上诉。'
                      : '例如：表见代理与狭义无权代理在法律后果上的核心区别是什么？'
                  }
                  className="mt-1 w-full rounded-ctl border border-line bg-surface px-2.5 py-2 text-[13px] text-ink"
                />
              </label>
              {editor.cardType === 'cloze' ? (
                <label className="block text-[12px]">
                  <span className="text-muted">易混对比栏（背面重点对比易混淆期间/数字）</span>
                  <input
                    type="text"
                    value={editor.contrastNote}
                    onChange={(e) => setEditor({ ...editor, contrastNote: e.target.value })}
                    placeholder="例如：判决上诉 15 日 vs 裁定上诉 10 日（刑诉为 10 日 / 5 日）"
                    className="mt-1 w-full rounded-ctl border border-line bg-surface px-2.5 py-1.5 text-[12.5px] text-ink"
                  />
                </label>
              ) : null}
              <label className="block text-[12px]">
                <span className="text-muted">
                  {editor.cardType === 'cloze'
                    ? '法条依据与补充说明（可选，关键词可用【】加粗）'
                    : '背面核心规范（分点列出要件与法条，关键词可用【】加粗）'}
                </span>
                <textarea
                  rows={editor.cardType === 'cloze' ? 2 : 4}
                  value={editor.back}
                  onChange={(e) => setEditor({ ...editor, back: e.target.value })}
                  placeholder={
                    editor.cardType === 'cloze'
                      ? '【《民事诉讼法》第171条】上诉期间属于法定不变期间。'
                      : '1. 【表见代理】有效，由被代理人直接承担法律后果；2. 【狭义无权代理】效力待定…'
                  }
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
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      ['all', `全部 (${totalCards})`],
                      ['cloze', `遮字期间 (${clozeTotalCount})`],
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
                <div className="flex flex-wrap items-center gap-2">
                  {legacyRefactorCards.length > 0 ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setRefactorSheetOpen(true)}
                      className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-ctl border border-warn/45 bg-warn-soft px-3 text-[11.5px] font-medium text-warn hover:border-warn disabled:opacity-50"
                    >
                      重构待清洗旧卡（{legacyRefactorCards.length} 张）
                    </button>
                  ) : null}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleImportBuiltInCloze()}
                    className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-ctl border border-accent/40 bg-accent-soft px-3 text-[11.5px] font-medium text-accent hover:border-accent disabled:opacity-50"
                  >
                    导入高频法定期间种子卡（可选）({builtInClozeExistingCount}/{BUILT_IN_CLOZE_PERIOD_SEEDS.length})
                  </button>
                </div>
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
                          {c.cardType === 'cloze' ? (
                            <StatusPill tone="warn">遮字期间</StatusPill>
                          ) : resolveCardView(c).needsRefactor ? (
                            <span className="shrink-0 whitespace-nowrap rounded border border-line bg-surface-2/80 px-1.5 py-0.5 text-[10.5px] text-faint">
                              待重构
                            </span>
                          ) : null}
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
                        {c.cardType === 'cloze'
                          ? stripClozeMarkers(c.front)
                          : resolveCardView(c).title}
                      </p>
                      <div className="flex flex-wrap items-center gap-3 border-t border-surface-2 pt-2 text-[11.5px]">
                        <button
                          type="button"
                          onClick={() => {
                            const view = resolveCardView(c);
                            setEditor({
                              mode: 'edit',
                              cardId: c.id,
                              cardType: view.cardType,
                              front: view.cardType === 'cloze' ? c.front : view.title,
                              back: view.rule,
                              contrastNote: view.contrastNote,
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
                        {c.legacySnapshot ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void revertLegacyCardRefactor(c.id).then(() =>
                                setNotice('已一键回退为重构前旧版原文'),
                              )
                            }
                            className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-ctl px-2 text-warn hover:underline"
                          >
                            回退旧版
                          </button>
                        ) : null}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void deleteCard(c.id).then(() => setNotice('已删除卡片'))
                          }
                          className="ml-auto inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-ctl px-2 text-bad/80 hover:text-bad"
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
            /* 正在复习卡片（区分遮字挖空卡与标准问答/原子卡） */
            (() => {
              const view = resolveCardView(current);
              const isCloze = view.cardType === 'cloze';
              const isLegacyCard = !isCloze && view.needsRefactor;
              const hadSourceQuestion =
                Boolean(view.sourceQuestionId) ||
                current.refType === 'question' ||
                current.id.startsWith('cd_q_');
              const isFavored = (current.tags ?? []).includes('收藏');

              function handleRevealClozeBlank(blankIdx: number, totalBlanks: number) {
                haptic(10);
                setRevealedBlanks((prev) => {
                  const next = prev.includes(blankIdx) ? prev : [...prev, blankIdx];
                  if (totalBlanks <= 1 || next.length >= totalBlanks) {
                    setFlipped(true);
                  }
                  return next;
                });
              }

              return (
                <div className="space-y-3">
                  {isCloze ? (
                    <div
                      key={current.id}
                      className={`lm-card lm-card-in flex min-h-[256px] flex-col justify-between gap-4 border-accent/25 p-5 ${
                        leaving ? 'pointer-events-none lm-card-out' : ''
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <SubjectPill name={SUBJECT_LABELS[current.subjectId ?? ''] ?? '题目'} />
                          <StatusPill tone="warn">法定期间 · 遮字自测</StatusPill>
                          <span className="text-[11.5px] text-muted">
                            {current.state === 'relearning'
                              ? '重学中'
                              : current.state === 'new'
                                ? '新卡'
                                : `第 ${current.reps + 1} 次`}
                          </span>
                          {isFavored ? <StatusPill tone="good">★ 收藏</StatusPill> : null}
                          {isLeech(current) ? (
                            <StatusPill tone="bad">易忘 ×{current.lapses}</StatusPill>
                          ) : null}
                        </div>
                        <div className="flex items-center gap-2.5 text-[11px]">
                          <button
                            type="button"
                            onClick={() => void handleToggleFavoriteCurrent()}
                            className="text-muted hover:text-accent"
                            title="快捷键 S 收藏/取消收藏"
                          >
                            {isFavored ? '已收藏' : '收藏'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setStatuteOpen(true)}
                            className="text-muted hover:text-accent"
                            title="快捷键 C 打开法典速查抽屉"
                          >
                            查法条
                          </button>
                          <span className="text-faint lm-mono">ease {current.ease.toFixed(1)}</span>
                        </div>
                      </div>

                      <div className="py-2">
                        <ClozeText
                          text={current.front}
                          revealed={flipped}
                          revealedBlanks={revealedBlanks}
                          onRevealBlank={handleRevealClozeBlank}
                        />
                      </div>

                      {flipped ? (
                        <div className="lm-rise space-y-3 border-t border-line/80 pt-3.5">
                          <ContrastNoteBox note={view.contrastNote} />

                          {view.rule ? (
                            <div className="space-y-1">
                              <p className="text-[11.5px] font-semibold text-accent">
                                规范依据与要点
                              </p>
                              <AtomicRuleText text={view.rule} />
                            </div>
                          ) : null}

                          {view.pitfall ? (
                            <div className="rounded-ctl border border-warn/35 bg-warn-soft px-3 py-2 text-[12px] leading-relaxed text-ink-2">
                              <span className="mr-1.5 font-semibold text-warn">踩坑提示：</span>
                              <span>{view.pitfall}</span>
                            </div>
                          ) : null}

                          {view.lawSource || view.lawRef ? (
                            <div
                              data-testid="cloze-law-source"
                              className="flex flex-wrap items-center gap-1.5 rounded-ctl border border-line bg-surface-2/40 px-3 py-2 text-[11.5px] text-muted"
                            >
                              {view.effectiveStatus ? (
                                <StatusPill
                                  tone={view.effectiveStatus === '现行有效' ? 'good' : 'warn'}
                                >
                                  {view.effectiveStatus}
                                </StatusPill>
                              ) : null}
                              <span>依据：{view.lawSource || view.lawRef}</span>
                            </div>
                          ) : null}

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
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
                            <div className="flex items-center gap-3">
                              <button
                                type="button"
                                onClick={() =>
                                  setEditor({
                                    mode: 'edit',
                                    cardId: current.id,
                                    cardType: 'cloze',
                                    front: current.front,
                                    back: view.rule,
                                    contrastNote: view.contrastNote,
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
                                onClick={() => {
                                  setFlipped(false);
                                  setRevealedBlanks([]);
                                }}
                                className="text-faint hover:text-ink"
                              >
                                重新遮挡
                              </button>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-col items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => {
                              haptic(10);
                              setFlipped(true);
                            }}
                            className="lm-press rounded-full border border-accent/45 bg-accent-soft px-4 py-1.5 text-xs font-semibold text-accent hover:border-accent"
                          >
                            揭晓答案
                          </button>
                          <p className="text-center text-[11px] text-faint">
                            点击任意 [ 遮挡期间 ] 胶囊，或按 Space / Enter 揭晓
                          </p>
                        </div>
                      )}
                    </div>
                  ) : (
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
                              {isLegacyCard ? (
                                <span className="shrink-0 whitespace-nowrap rounded border border-line bg-surface-2/80 px-1.5 py-0.5 text-[10.5px] text-faint">
                                  待重构
                                </span>
                              ) : null}
                              <span className="shrink-0 whitespace-nowrap text-[11.5px] text-muted">
                                {current.state === 'relearning'
                                  ? '重学中'
                                  : current.state === 'new'
                                    ? '新卡'
                                    : `第 ${current.reps + 1} 次`}
                              </span>
                              {isFavored ? <StatusPill tone="good">★ 收藏</StatusPill> : null}
                              {isLeech(current) ? (
                                <StatusPill tone="bad">易忘 ×{current.lapses}</StatusPill>
                              ) : null}
                            </div>
                            <span className="shrink-0 whitespace-nowrap text-[11px] text-faint lm-mono">
                              ease {current.ease.toFixed(1)}
                            </span>
                          </div>
                          {isLegacyCard ? (
                            <div className="my-2 w-full rounded-ctl border border-line/80 bg-surface-2/35 p-3 text-left">
                              <p className="mb-1 text-[11px] text-faint">
                                历史旧卡（待后续清洗，完整保留可滚动阅读）
                              </p>
                              <div className="max-h-48 overflow-y-auto pr-1 text-[14.5px] leading-[1.68] whitespace-pre-wrap text-ink">
                                {view.title}
                              </div>
                            </div>
                          ) : (
                            <p className="lm-prose py-4 text-center font-display text-[17px] leading-relaxed font-bold text-ink">
                              {view.title}
                            </p>
                          )}
                          <p className="text-center text-[11.5px] text-faint">
                            点击或按空格 / Enter 查看核心规范
                          </p>
                        </button>

                        <div
                          className={`lm-card lm-flip-face flex min-h-[248px] flex-col justify-between gap-3 overflow-y-auto border-accent/25 p-5 ${
                            flipped ? '' : 'pointer-events-none opacity-0'
                          }`}
                          data-face="back"
                        >
                          <div className="space-y-3">
                            <div className="flex items-center justify-between border-b border-surface-2 pb-2">
                              <span className="text-[11.5px] font-semibold text-accent">
                                核心规则与法条
                              </span>
                              <div className="flex items-center gap-3 text-[11px]">
                                <button
                                  type="button"
                                  onClick={() => setStatuteOpen(true)}
                                  className="text-muted hover:text-accent"
                                >
                                  查法条
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditor({
                                      mode: 'edit',
                                      cardId: current.id,
                                      cardType: 'standard',
                                      front: view.title,
                                      back: view.rule,
                                      contrastNote: view.contrastNote,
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

                            {isLegacyCard ? (
                              <details open className="rounded-ctl border border-line/80 bg-surface-2/30 p-3">
                                <summary className="cursor-pointer text-[11.5px] font-medium text-muted select-none">
                                  历史旧卡解析（可折叠/滚动完整阅读）
                                </summary>
                                <div className="mt-2 max-h-52 overflow-y-auto pr-1 text-[14px] leading-[1.65] whitespace-pre-wrap text-ink-2">
                                  {view.rule}
                                </div>
                              </details>
                            ) : (
                              <AtomicRuleText text={view.rule} />
                            )}

                            {view.contrastNote ? <ContrastNoteBox note={view.contrastNote} /> : null}

                            {view.pitfall ? (
                              <div className="rounded-ctl border border-warn/35 bg-warn-soft px-3 py-2 text-[12px] leading-relaxed text-ink-2">
                                <span className="mr-1.5 font-semibold text-warn">踩坑提示：</span>
                                <span>{view.pitfall}</span>
                              </div>
                            ) : null}

                            {view.lawSource || view.lawRef ? (
                              <div className="flex flex-wrap items-center gap-1.5 rounded-ctl border border-line bg-surface-2/40 px-3 py-2 text-[11.5px] text-muted">
                                {view.effectiveStatus ? (
                                  <StatusPill
                                    tone={view.effectiveStatus === '现行有效' ? 'good' : 'warn'}
                                  >
                                    {view.effectiveStatus}
                                  </StatusPill>
                                ) : null}
                                <span>法条依据：{view.lawSource || view.lawRef}</span>
                              </div>
                            ) : null}

                            {view.tags.length > 0 ? (
                              <div className="flex flex-wrap gap-1.5">
                                {view.tags.map((t) => (
                                  <span
                                    key={t}
                                    className="shrink-0 whitespace-nowrap rounded-full bg-surface-2 px-2 py-0.5 text-[10.5px] text-muted"
                                  >
                                    #{t}
                                  </span>
                                ))}
                              </div>
                            ) : null}
                          </div>

                          {view.sourceQuestionId && currentSourceQuestionExists ? (
                            <div className="border-t border-surface-2 pt-2 text-right">
                              <button
                                type="button"
                                onClick={() => setSourceModalQuestionId(view.sourceQuestionId)}
                                className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-ctl border border-line bg-surface px-3.5 text-[12px] font-medium text-muted transition-colors hover:border-accent/50 hover:text-accent"
                              >
                                查看关联原题
                              </button>
                            </div>
                          ) : hadSourceQuestion ? (
                            <div className="border-t border-surface-2 pt-2 text-right">
                              <span className="inline-flex min-h-[32px] items-center whitespace-nowrap text-[11.5px] text-faint">
                                关联原题已移除
                              </span>
                            </div>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  )}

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
                        className="flex min-h-[48px] min-w-[48px] shrink-0 flex-col items-center justify-center whitespace-nowrap rounded-ctl border border-line bg-card px-1.5 py-2 text-center transition-colors hover:border-accent/50 disabled:opacity-50"
                      >
                        <div className={`text-[12px] font-semibold ${r.tone}`}>
                          {r.label}
                          <span className="ml-0.5 hidden text-[10px] font-normal text-faint sm:inline">
                            [{r.keyHint}]
                          </span>
                        </div>
                        <div className="text-[10px] text-faint">{previews[r.value].label}</div>
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center justify-between text-[11.5px] text-faint">
                    <span>
                      {queue.length > 1
                        ? `队列里还有 ${queue.length - 1} 张待学卡片`
                        : '这是本轮最后一张'}
                    </span>
                    <span className="hidden sm:inline">
                      Space/Enter 翻面 · 1-4 评分 · S 收藏 · C 查法条 · Z 撤销
                    </span>
                  </div>
                </div>
              );
            })()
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
                <div className="flex flex-wrap justify-center gap-2">
                  {builtInClozeExistingCount < BUILT_IN_CLOZE_PERIOD_SEEDS.length ? (
                    <Button
                      onClick={() => void handleImportBuiltInCloze()}
                      disabled={busy}
                      className="min-h-[48px] min-w-[48px] shrink-0 whitespace-nowrap"
                    >
                      导入高频法定期间种子卡（可选）
                    </Button>
                  ) : null}
                  {snapshot.wrongs.length > 0 ? (
                    <Button
                      variant={
                        builtInClozeExistingCount < BUILT_IN_CLOZE_PERIOD_SEEDS.length
                          ? 'ghost'
                          : 'primary'
                      }
                      onClick={buildCardsFromWrong}
                      disabled={busy}
                    >
                      从 {snapshot.wrongs.length} 道错题生成卡片
                    </Button>
                  ) : (
                    <Button variant="ghost" onClick={() => navigate('/practice')}>
                      去刷一组题
                    </Button>
                  )}
                </div>
              }
            />
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {snapshot.wrongs.length === 0 && snapshot.masteredItems.length === 0 ? (
            <EmptyState
              icon="wrong"
              title="错题本是空的"
              body="练一组题，答错或标为不确定的题目会自动进来；连续答对达到阈值后自动转为「已攻克」。"
              action={
                <Button
                  onClick={() => navigate('/practice')}
                  className="min-h-[48px] min-w-[48px] shrink-0 whitespace-nowrap"
                >
                  去刷一组题
                </Button>
              }
            />
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Segmented
                  label="错题状态筛选"
                  value={wrongTab}
                  onChange={setWrongTab}
                  options={[
                    { value: 'open', label: `待攻克 (${filteredOpenWrongs.length})` },
                    { value: 'mastered', label: `已攻克 (${filteredMasteredWrongs.length})` },
                  ]}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    onClick={() => void handleStartWrongbook()}
                    disabled={busy || filteredOpenWrongs.length === 0}
                    className="min-h-[48px] min-w-[48px] shrink-0 whitespace-nowrap"
                  >
                    错题重刷（{filteredOpenWrongs.length} 题）
                  </Button>
                  {filteredOpenWrongs.length > 0 ? (
                    <Button
                      variant="ghost"
                      onClick={buildCardsFromWrong}
                      disabled={busy}
                      className="min-h-[48px] min-w-[48px] shrink-0 whitespace-nowrap"
                    >
                      一键提炼记忆卡
                    </Button>
                  ) : null}
                </div>
              </div>

              {wrongSubjectOptions.length > 1 || wrongBankOptions.length > 1 ? (
                <div className="flex flex-wrap items-center gap-2">
                  {wrongSubjectOptions.length > 1 ? (
                    <select
                      aria-label="错题本按科目筛选"
                      value={wrongSubjectFilter}
                      onChange={(e) => setWrongSubjectFilter(e.target.value as SubjectCode | '')}
                      className="min-h-[48px] rounded-ctl border border-line bg-card px-3 text-[12px] text-ink"
                    >
                      <option value="">全部科目</option>
                      {wrongSubjectOptions.map((s) => (
                        <option key={s.code} value={s.code}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  ) : null}
                  {wrongBankOptions.length > 1 ? (
                    <select
                      aria-label="错题本按题库筛选"
                      value={wrongBankFilter}
                      onChange={(e) => setWrongBankFilter(e.target.value)}
                      className="min-h-[48px] rounded-ctl border border-line bg-card px-3 text-[12px] text-ink"
                    >
                      <option value="">全部题库</option>
                      {wrongBankOptions.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                  ) : null}
                </div>
              ) : null}

              {wrongTab === 'open' ? (
                filteredOpenWrongs.length === 0 ? (
                  <EmptyState
                    icon="wrong"
                    title="当前没有待攻克错题"
                    body={
                      snapshot.masteredItems.length > 0
                        ? `你已攻克 ${snapshot.masteredItems.length} 道错题，可切到「已攻克」查看或手动重置。`
                        : '当前筛选下没有待攻克错题，可切换科目或题库查看。'
                    }
                    action={
                      snapshot.masteredItems.length > 0 ? (
                        <Button
                          variant="ghost"
                          onClick={() => setWrongTab('mastered')}
                          className="min-h-[48px] min-w-[48px] shrink-0 whitespace-nowrap"
                        >
                          查看已攻克（{snapshot.masteredItems.length}）
                        </Button>
                      ) : null
                    }
                  />
                ) : (
                  filteredOpenWrongs.map((w) => {
                    const q = wrongQuestions.get(w.questionId);
                    return (
                      <Card key={w.id} className="space-y-2.5 p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <SubjectPill name={SUBJECT_LABELS[w.subjectId ?? ''] ?? '题目'} />
                            <span className="shrink-0 whitespace-nowrap text-[11.5px] text-muted lm-mono">
                              错 {w.wrongCount} 次 · 连对 {w.consecutiveCorrect}/{masteryTarget}
                            </span>
                            {q?.isUncertain ? (
                              <StatusPill tone="warn">不确定</StatusPill>
                            ) : null}
                            {shouldRecommendAiDistill({
                              wrongCount: w.wrongCount,
                              isUncertain: q?.isUncertain,
                            }) ? (
                              <StatusPill tone="warn">建议提炼</StatusPill>
                            ) : null}
                          </div>
                          <StatusPill tone="bad">待攻克</StatusPill>
                        </div>
                        <p className="lm-prose line-clamp-2 text-[13px] leading-relaxed font-medium text-ink">
                          {q?.stem ?? '（题目已被删除）'}
                        </p>
                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-surface-2 pt-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => navigate(`/bank/q/${w.questionId}`)}
                              className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-ctl px-2.5 text-[12px] font-semibold text-accent hover:bg-accent-soft/60"
                            >
                              查看原题
                            </button>
                            {q && !isRubricScored(q.type) ? (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleDistillSingleWrong(q)}
                                className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-ctl border border-accent/40 bg-accent-soft px-3 text-[11.5px] font-medium text-accent transition-colors hover:border-accent disabled:opacity-45"
                              >
                                提炼为记忆卡
                              </button>
                            ) : null}
                            {q && isRubricScored(q.type) && q.rubric ? (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleBuildSubjectiveWrongCards(q)}
                                className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-ctl border border-accent/40 bg-accent-soft px-3 text-[11.5px] font-medium text-accent transition-colors hover:border-accent disabled:opacity-45"
                              >
                                将缺失段落制卡
                              </button>
                            ) : null}
                          </div>
                          <span className="shrink-0 whitespace-nowrap text-[11px] text-faint">
                            连对 {masteryTarget} 次自动移出
                          </span>
                        </div>
                      </Card>
                    );
                  })
                )
              ) : filteredMasteredWrongs.length === 0 ? (
                <EmptyState
                  icon="wrong"
                  title="还没有已攻克的错题"
                  body={`在「错题重刷」中连续独立答对 ${masteryTarget} 次且未标记不确定，题目会自动进入已攻克列表。`}
                />
              ) : (
                <div className="space-y-2.5">
                  {filteredMasteredWrongs.map((w) => {
                    const q = wrongQuestions.get(w.questionId);
                    return (
                      <Card key={w.id} className="space-y-2 p-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <SubjectPill name={SUBJECT_LABELS[w.subjectId ?? ''] ?? '题目'} />
                            <StatusPill tone="good">已攻克</StatusPill>
                          </div>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleResetWrongStatus(w.id)}
                            className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-ctl border border-line bg-card px-3 text-[12px] font-medium text-accent hover:border-accent/50 disabled:opacity-50"
                          >
                            重置为待攻克
                          </button>
                        </div>
                        <p className="lm-prose line-clamp-2 text-[13px] leading-relaxed text-ink-2">
                          {q?.stem ?? w.questionId}
                        </p>
                      </Card>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      )}

      <LegacyRefactorSheet
        open={refactorSheetOpen}
        legacyCards={legacyRefactorCards}
        onClose={() => setRefactorSheetOpen(false)}
        onApplied={(msg) => setNotice(msg)}
      />

      <SourceQuestionSheet
        questionId={sourceModalQuestionId}
        onClose={() => setSourceModalQuestionId(null)}
      />

      <StatuteDrawer open={statuteOpen} onClose={() => setStatuteOpen(false)} />

      {notice ? (
        <p className="lm-toast" role="status">
          {notice}
        </p>
      ) : null}
    </div>
  );
}
