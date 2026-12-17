import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { Badge } from '@/components/Badge';
import { Icon } from '@/components/Icon';
import { Sheet } from '@/components/kit';
import { AnalysisTabs } from '@/components/question/AnalysisTabs';
import {
  AnswerSheet,
  AnswerSheetGrid,
  AnswerSheetLegend,
} from '@/components/question/AnswerSheet';
import { DisputeButton } from '@/components/question/DisputeButton';
import { LinkedLegalText } from '@/components/question/LinkedLegalText';
import { QuestionTimer } from '@/components/question/QuestionTimer';
import { RubricBreakdown } from '@/components/question/RubricBreakdown';
import { RubricPanel } from '@/components/question/RubricPanel';
import { StatuteDrawer } from '@/components/question/StatuteDrawer';
import { SubmitStampOverlay } from '@/components/question/SubmitStampOverlay';
import { btn } from '@/components/ui';
import { db } from '@/db/db';
import { setDisputed } from '@/db/repos/questions';
import { buildAtomicCardPrompt } from '@/domain/atomicCard';
import { splitCaseMaterial } from '@/domain/caseMaterial';
import { resolveDisputeMeta } from '@/domain/dispute';
import { haptic, loadHapticEnabled, saveHapticEnabled } from '@/domain/haptic';
import { isTypingInEditable } from '@/domain/keyboard';
import { buildDisplayOptions, mapOriginalKeysToDisplay } from '@/domain/optionShuffle';
import { isRubricScored } from '@/domain/questionKind';
import { isAiSimulated } from '@/domain/questionOrigin';
import {
  loadHighlightActors,
  loadReadingDensity,
  READING_DENSITY_LIST,
  READING_SCALES,
  saveHighlightActors,
  saveReadingDensity,
  type ReadingDensity,
  type ReadingScale,
} from '@/domain/readingPrefs';
import { emptyVerdicts, scoreRubric } from '@/domain/rubric';
import { grade } from '@/domain/scoring';
import type { StatuteRefTarget } from '@/domain/statuteRef';
import { splitLongNarrative, structureLegalStem } from '@/domain/stemFormat';
import {
  computeSwipeFrame,
  evaluateSwipeRelease,
  isSystemEdgeTouch,
  resolveSwipeLock,
  SWIPE_CLICK_SUPPRESS_MS,
  SWIPE_EASING,
  SWIPE_EXIT_MS,
  SWIPE_MAX_ROTATE_DEG,
  type SwipeDirection,
  type SwipeLock,
} from '@/domain/swipePhysics';
import type {
  Attempt,
  DisputeType,
  Question,
  RubricVerdict,
  Session,
  Source,
} from '@/schemas';
import { QUESTION_TYPE_LABELS } from '@shared/constants';
import {
  finishSession,
  getSessionDetail,
  markAttemptUncertain,
  recordAnswer,
} from '@/useCases/practice';
import { createAtomicCardFromQuestion, importAtomicCardJsonForQuestion } from '@/useCases/review';
import { createSubjectiveCards } from '@/useCases/subjectiveCards';

/** 快刷开关与"标疑"都只存本机：前者是习惯，后者是临时的阅读批注，都不该进题库。 */
const QUICK_SUBMIT_KEY = 'lawmate.quickSubmit';
function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** 避让输入框、显式禁滑区以及内部横向滚动容器，避免抢占手势。 */
function shouldIgnoreSwipeStart(target: EventTarget | null, boundary: HTMLElement): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.closest('input, textarea, select, [contenteditable="true"], [data-no-swipe], .lm-chiprow')) {
    return true;
  }
  let node: HTMLElement | null = target;
  while (node && node !== boundary) {
    if (node.scrollWidth > node.clientWidth + 2) {
      const overflowX = window.getComputedStyle(node).overflowX;
      if (overflowX === 'auto' || overflowX === 'scroll') return true;
    }
    node = node.parentElement;
  }
  return false;
}

const FLAGGED_KEY_PREFIX = 'lawmate.flagged.';

/** 交卷印章动画总时长与落定震动时机（ms） */
const STAMP_IMPACT_MS = 270;
const STAMP_TOTAL_MS = 460;

interface SwipeGestureState {
  startX: number;
  startY: number;
  lastX: number;
  startTime: number;
  lock: SwipeLock;
  thresholdCrossed: boolean;
}

/**
 * 单题工作台（中间独立滚动题卡 + 底部贴底固定操作栏）。
 * 用 `key={question.id}` 强制重挂载来重置内部状态，并承接切题滑入动画。
 */
function QuestionPanel({
  question,
  session,
  attempt,
  index,
  total,
  hasPrev,
  answeredCount,
  quickSubmit,
  readingScale,
  highlightActors,
  enterDirection,
  error,
  onToggleQuickSubmit,
  onSelectionDirtyChange,
  onPrev,
  onNext,
  onOpenSheet,
  onOpenStatute,
  onSwipeCommit,
  onBoundaryHit,
  onVerdictRecorded,
  onError,
  hotkeysDisabled,
  gesturesDisabled,
}: {
  question: Question;
  session: Session;
  attempt: Attempt | undefined;
  index: number;
  total: number;
  hasPrev: boolean;
  answeredCount: number;
  quickSubmit: boolean;
  readingScale: ReadingScale;
  highlightActors: boolean;
  enterDirection: SwipeDirection | null;
  error: string | null;
  onToggleQuickSubmit: () => void;
  /** 把"这一题有选了但没提交的答案"上报给外层，退出确认靠它判断 */
  onSelectionDirtyChange: (dirty: boolean) => void;
  onPrev: () => void;
  onNext: () => void;
  onOpenSheet: () => void;
  onOpenStatute: (target?: StatuteRefTarget) => void;
  onSwipeCommit: (direction: SwipeDirection) => void;
  onBoundaryHit: (edge: 'start' | 'end') => void;
  onVerdictRecorded: (verdict: Attempt['verdict']) => void;
  onError: (message: string) => void;
  hotkeysDisabled: boolean;
  gesturesDisabled: boolean;
}) {
  const isSubjective = isRubricScored(question.type);
  const caseSplit = splitCaseMaterial(question.stem, question.type);
  const structuredStem = useMemo(() => structureLegalStem(question.stem), [question.stem]);
  const [materialCollapsed, setMaterialCollapsed] = useState(false);
  const [selected, setSelected] = useState<string[]>(attempt?.selectedKeys ?? []);
  /** 排除法划线选项（存 originalKey） */
  const [eliminated, setEliminated] = useState<string[]>([]);
  /** 不确定（蒙题）标记：勾选后即使答对也会进错题重刷池并生成 SM-2 记忆卡 */
  const [uncertain, setUncertain] = useState<boolean>(() => attempt?.confidence === 1);
  const [uncertainBusy, setUncertainBusy] = useState(false);
  /** 仅标记本题在当前挂载周期内刚刚提交判分，避免翻看历史已答题时重复抖动或触发震动 */
  const [justSubmitted, setJustSubmitted] = useState(false);
  const [draftAnswer, setDraftAnswer] = useState('');
  const [evaluating, setEvaluating] = useState(false);
  /** 主观题自评页已手动打分的采分点集合：未打分前保持中性「待评」态，避免满屏红底「未中」噪音 */
  const [evaluatedPointIds, setEvaluatedPointIds] = useState<Set<string>>(() => new Set());
  /** 主观题顶部「标疑」收纳栏展开态：默认收起，点击「标疑」后在下方展开独立一行争议状态栏 */
  const [disputeTrayOpen, setDisputeTrayOpen] = useState(false);
  const [subjectiveVerdicts, setSubjectiveVerdicts] = useState<RubricVerdict[]>(() => {
    if (attempt?.rubricVerdicts && attempt.rubricVerdicts.length > 0) {
      return attempt.rubricVerdicts;
    }
    return question.rubric ? emptyVerdicts(question.rubric) : [];
  });
  const [busy, setBusy] = useState(false);
  const [flagBusy, setFlagBusy] = useState(false);
  const [cardBusy, setCardBusy] = useState(false);
  const [cardNotice, setCardNotice] = useState<string | null>(null);
  const [aiPasteOpen, setAiPasteOpen] = useState(false);
  const [aiJsonText, setAiJsonText] = useState('');
  const [flagged, setFlagged] = useState(
    () => localStorage.getItem(`${FLAGGED_KEY_PREFIX}${question.id}`) === '1',
  );
  const [startedAt] = useState(() => Date.now());

  const stageRef = useRef<HTMLDivElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const feedbackRef = useRef<HTMLDivElement | null>(null);
  const gestureRef = useRef<SwipeGestureState | null>(null);
  const exitingRef = useRef(false);
  const animTimerRef = useRef<number | null>(null);
  const suppressClickUntilRef = useRef(0);

  const shuffleActive =
    Boolean(session.config.shuffleOptions) && !isSubjective && question.type !== 'tf';
  const displayOptions = useMemo(
    () => buildDisplayOptions(question, shuffleActive, `${session.id}:${question.id}`),
    [question, shuffleActive, session.id],
  );
  const isWrongbookMode = session.mode === 'wrongbook';
  const isLast = index === total - 1;

  const sourceIdsKey = question.sourceIds.join(',');
  const sources = useLiveQuery(
    async () => {
      if (question.sourceIds.length === 0) return [] as Source[];
      const rows = await db.sources.bulkGet(question.sourceIds);
      return rows.filter((s): s is Source => s !== undefined);
    },
    [question.id, sourceIdsKey],
    [] as Source[],
  );
  const simulated = isAiSimulated(sources);

  const feedback =
    !isSubjective && session.config.instantFeedback && attempt
      ? grade(question, attempt.selectedKeys, session.scoringPolicy)
      : null;

  const rubricFeedback =
    isSubjective && session.config.instantFeedback && attempt && question.rubric
      ? scoreRubric(question.rubric, attempt.rubricVerdicts)
      : null;

  const verdictText = feedback
    ? feedback.verdict === 'correct'
      ? '回答正确'
      : feedback.verdict === 'partial'
        ? '部分正确'
        : feedback.verdict === 'invalid'
          ? '题目数据异常'
          : '回答错误'
    : rubricFeedback
      ? rubricFeedback.verdict === 'correct'
        ? '回答正确'
        : rubricFeedback.verdict === 'partial'
          ? '部分正确'
          : rubricFeedback.verdict === 'invalid'
            ? '题目数据异常'
            : rubricFeedback.verdict === 'unanswered'
              ? '未作答'
              : '回答错误'
      : '';

  const selectedDirty =
    !attempt && (isSubjective ? draftAnswer.trim().length > 0 || evaluating : selected.length > 0);

  useEffect(() => {
    onSelectionDirtyChange(selectedDirty);
  }, [selectedDirty, onSelectionDirtyChange]);

  // 切题时确保内部滚动条归零，避免上一题滚动位置残留
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  }, [question.id]);

  // 刚提交判分后，若解析区刚好在折线下方，轻柔滚动进视野
  useEffect(() => {
    if (!justSubmitted || (!feedback && !rubricFeedback)) return;
    const node = feedbackRef.current;
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [justSubmitted, feedback, rubricFeedback]);

  // 左右滑动跟手拖拽物理引擎：直接操作 cardRef.style 保证 Android 120Hz 零卡顿
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    const clearAnimTimer = () => {
      if (animTimerRef.current !== null) {
        window.clearTimeout(animTimerRef.current);
        animTimerRef.current = null;
      }
    };

    const resetCardStyle = () => {
      const card = cardRef.current;
      if (!card) return;
      card.style.transition = '';
      card.style.transform = '';
      card.style.opacity = '';
    };

    const onTouchStart = (e: TouchEvent) => {
      // 仅针对客观题（含错题重刷）接管水平切题，严禁拦截主观题草稿输入手势
      if (gesturesDisabled || isSubjective || exitingRef.current || e.touches.length !== 1) return;
      const t = e.touches[0];
      if (!t) return;
      const viewportWidth = window.innerWidth || stage.clientWidth || 360;
      // 避让 Android 系统左右边缘侧滑返回（28px 安全区）
      if (isSystemEdgeTouch(t.clientX, viewportWidth)) return;
      if (shouldIgnoreSwipeStart(e.target, stage)) return;

      clearAnimTimer();
      gestureRef.current = {
        startX: t.clientX,
        startY: t.clientY,
        lastX: t.clientX,
        startTime: performance.now(),
        lock: 'undecided',
        thresholdCrossed: false,
      };
    };

    const onTouchMove = (e: TouchEvent) => {
      const g = gestureRef.current;
      const card = cardRef.current;
      if (!g || !card || exitingRef.current) return;
      if (e.touches.length !== 1) {
        gestureRef.current = null;
        resetCardStyle();
        return;
      }
      const t = e.touches[0];
      if (!t) return;

      const dx = t.clientX - g.startX;
      const dy = t.clientY - g.startY;
      g.lastX = t.clientX;

      if (g.lock === 'vertical') return;
      if (g.lock === 'undecided') {
        const nextLock = resolveSwipeLock(dx, dy);
        if (nextLock === 'undecided') return;
        g.lock = nextLock;
        if (nextLock === 'vertical') return;
      }

      // 已锁定水平拖拽：清除可能尚未结束的入场动画，接管事件防止水平误滚与垂直抖动
      if (e.cancelable) e.preventDefault();
      card.style.animation = 'none';

      const width = stage.clientWidth || window.innerWidth || 360;
      const frame = computeSwipeFrame({
        dx,
        containerWidth: width,
        canGoPrev: hasPrev,
        canGoNext: !isLast,
      });

      if (frame.crossedThreshold && !g.thresholdCrossed) {
        g.thresholdCrossed = true;
        haptic(10);
      } else if (!frame.crossedThreshold && g.thresholdCrossed && Math.abs(dx) < width * 0.2) {
        g.thresholdCrossed = false;
      }

      // 无障碍降级：系统开启减少动态效果时跳过倾角与跟手滑行位移
      if (prefersReducedMotion()) return;

      card.style.transition = 'none';
      card.style.transform = `translate3d(${frame.effectiveDx.toFixed(1)}px, 0, 0) rotate(${frame.rotateDeg.toFixed(2)}deg)`;
      card.style.opacity = frame.opacity.toFixed(3);
    };

    const onTouchEnd = (e: TouchEvent) => {
      const g = gestureRef.current;
      gestureRef.current = null;
      const card = cardRef.current;
      if (!g || !card || g.lock !== 'horizontal' || exitingRef.current) return;

      // 本轮已判定为水平拖拽：拦截紧随其后的合成 click，防止松手误选选项
      suppressClickUntilRef.current = performance.now() + SWIPE_CLICK_SUPPRESS_MS;

      const touch = e.changedTouches[0];
      const endX = touch ? touch.clientX : g.lastX;
      const dx = endX - g.startX;
      const elapsedMs = Math.max(1, performance.now() - g.startTime);
      const width = stage.clientWidth || window.innerWidth || 360;
      const reducedMotion = prefersReducedMotion();

      const outcome = evaluateSwipeRelease({
        dx,
        elapsedMs,
        containerWidth: width,
        canGoPrev: hasPrev,
        canGoNext: !isLast,
      });

      if (outcome.kind === 'commit') {
        if (!g.thresholdCrossed) haptic(10);
        if (reducedMotion) {
          resetCardStyle();
          onSwipeCommit(outcome.direction);
          return;
        }
        exitingRef.current = true;
        const exitX = outcome.direction === 'next' ? -width * 1.04 : width * 1.04;
        const exitRot =
          outcome.direction === 'next' ? -SWIPE_MAX_ROTATE_DEG : SWIPE_MAX_ROTATE_DEG;
        card.style.transition = `transform ${SWIPE_EXIT_MS}ms ${SWIPE_EASING}, opacity 180ms ease-out`;
        card.style.transform = `translate3d(${exitX.toFixed(1)}px, 0, 0) rotate(${exitRot}deg)`;
        card.style.opacity = '0';

        animTimerRef.current = window.setTimeout(() => {
          animTimerRef.current = null;
          exitingRef.current = false;
          onSwipeCommit(outcome.direction);
        }, SWIPE_EXIT_MS);
        return;
      }

      if (outcome.kind === 'boundary' && outcome.notify) {
        onBoundaryHit(outcome.edge);
      }

      if (reducedMotion) {
        resetCardStyle();
        return;
      }

      // 边界阻尼回弹 或 未达阈值弹簧回弹
      card.style.transition =
        'transform 260ms cubic-bezier(0.34, 1.56, 0.64, 1), opacity 200ms ease-out';
      card.style.transform = 'translate3d(0px, 0, 0) rotate(0deg)';
      card.style.opacity = '1';

      animTimerRef.current = window.setTimeout(() => {
        animTimerRef.current = null;
        resetCardStyle();
      }, 270);
    };

    // 异常中断（来电、通知栏下拉、系统接管手势）：立即归位清态，绝不误切题或弹窗
    const onTouchCancel = () => {
      const hadHorizontal = gestureRef.current?.lock === 'horizontal';
      gestureRef.current = null;
      exitingRef.current = false;
      clearAnimTimer();
      if (hadHorizontal) {
        suppressClickUntilRef.current = performance.now() + SWIPE_CLICK_SUPPRESS_MS;
      }
      resetCardStyle();
    };

    const onClickCapture = (e: MouseEvent) => {
      if (performance.now() < suppressClickUntilRef.current) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    stage.addEventListener('touchstart', onTouchStart, { passive: true });
    stage.addEventListener('touchmove', onTouchMove, { passive: false });
    stage.addEventListener('touchend', onTouchEnd, { passive: true });
    stage.addEventListener('touchcancel', onTouchCancel, { passive: true });
    stage.addEventListener('click', onClickCapture, { capture: true });

    return () => {
      clearAnimTimer();
      stage.removeEventListener('touchstart', onTouchStart);
      stage.removeEventListener('touchmove', onTouchMove);
      stage.removeEventListener('touchend', onTouchEnd);
      stage.removeEventListener('touchcancel', onTouchCancel);
      stage.removeEventListener('click', onClickCapture, { capture: true });
    };
  }, [gesturesDisabled, isSubjective, hasPrev, isLast, onSwipeCommit, onBoundaryHit]);

  function choose(key: string) {
    if (busy || attempt || feedback || isSubjective) return;
    setEliminated((prev) => prev.filter((k) => k !== key));
    if (question.type === 'multi' || question.type === 'indefinite') {
      setSelected((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
      return;
    }
    setSelected([key]);
    // 单选点击即提交快捷开关：多选/不定项仍需手动确认提交
    if (question.type === 'single' && quickSubmit) void submit([key]);
  }

  function toggleEliminate(originalKey: string) {
    if (busy || attempt || feedback || isSubjective) return;
    setEliminated((prev) => {
      const next = prev.includes(originalKey)
        ? prev.filter((k) => k !== originalKey)
        : [...prev, originalKey];
      if (!prev.includes(originalKey)) {
        setSelected((sel) => sel.filter((k) => k !== originalKey));
      }
      return next;
    });
  }

  // 桌面端全键盘疾速刷题流（严格判断 document.activeElement，避免主观题输入误触）：
  // A-D/1-4 选答，Enter/Space 提交或下一题，←/→ 切题（带滑动动画），S 标记不确定，C 由外层一键开关法典抽屉
  useEffect(() => {
    if (hotkeysDisabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingInEditable(e)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const upper = e.key.toUpperCase();
      if (upper === 'S') {
        e.preventDefault();
        void handleToggleUncertain();
        return;
      }
      if (upper === 'X') {
        e.preventDefault();
        toggleFlag();
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (hasPrev) onPrev();
        else onBoundaryHit('start');
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (!isLast) onNext();
        else onBoundaryHit('end');
        return;
      }
      if (isSubjective) return;

      if (!attempt && !feedback) {
        let optIdx = -1;
        if (/^[A-F]$/.test(upper)) optIdx = upper.charCodeAt(0) - 65;
        else if (/^[1-6]$/.test(e.key)) optIdx = Number(e.key) - 1;
        if (optIdx >= 0 && optIdx < displayOptions.length) {
          e.preventDefault();
          choose(displayOptions[optIdx]!.originalKey);
          return;
        }
        if ((e.key === 'Enter' || e.code === 'Space') && selected.length > 0 && !busy) {
          e.preventDefault();
          void submit(selected);
          return;
        }
      } else if ((e.key === 'Enter' || e.code === 'Space') && (feedback || rubricFeedback)) {
        e.preventDefault();
        onNext();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  function toggleFlag() {
    const next = !flagged;
    const key = `${FLAGGED_KEY_PREFIX}${question.id}`;
    if (next) localStorage.setItem(key, '1');
    else localStorage.removeItem(key);
    setFlagged(next);
  }

  async function markDisputed(type: DisputeType) {
    setFlagBusy(true);
    try {
      await setDisputed(question.id, true, question.disputedNote, type);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setFlagBusy(false);
    }
  }

  async function clearDisputed() {
    setFlagBusy(true);
    try {
      await setDisputed(question.id, false, question.disputedNote, null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setFlagBusy(false);
    }
  }

  async function submit(keys: string[]) {
    setBusy(true);
    try {
      const saved = await recordAnswer({
        sessionId: session.id,
        questionId: question.id,
        selectedKeys: keys,
        uncertain,
        elapsedMs: Date.now() - startedAt,
      });
      const verdict = saved.attempt.verdict;
      setJustSubmitted(true);
      onVerdictRecorded(verdict);
      if (session.config.instantFeedback) {
        if (verdict === 'correct') {
          haptic(15);
        } else if (verdict === 'wrong' || verdict === 'partial') {
          haptic([25, 45, 25]);
        }
      } else {
        onNext();
      }
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleUncertain() {
    if (uncertainBusy || busy) return;
    if (!attempt) {
      setUncertain((v) => !v);
      return;
    }
    if (uncertain) return;
    setUncertainBusy(true);
    try {
      const res = await markAttemptUncertain(session.id, question.id);
      setUncertain(true);
      setCardNotice(
        res.cardCreated
          ? '已标记不确定：已加入错题重刷池并生成 SM-2 记忆卡'
          : '已标记不确定：已加入错题重刷池（保留已有记忆卡进度）',
      );
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setUncertainBusy(false);
    }
  }

  async function submitSubjective(verdicts: RubricVerdict[]) {
    setBusy(true);
    try {
      const saved = await recordAnswer({
        sessionId: session.id,
        questionId: question.id,
        rubricVerdicts: verdicts,
        uncertain,
        elapsedMs: Date.now() - startedAt,
      });
      const verdict = saved.attempt.verdict;
      setJustSubmitted(true);
      onVerdictRecorded(verdict);
      if (session.config.instantFeedback) {
        if (verdict === 'correct') haptic(15);
        else if (verdict === 'wrong' || verdict === 'partial') haptic([25, 45, 25]);
      } else {
        onNext();
      }
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleBuildSubjectiveCards() {
    if (!rubricFeedback || !question.rubric) return;
    setCardBusy(true);
    try {
      const res = await createSubjectiveCards({
        question,
        scoreResult: rubricFeedback,
        sources,
      });
      setCardNotice(res.message);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setCardBusy(false);
    }
  }

  async function handleDistillObjectiveCard() {
    setCardBusy(true);
    setCardNotice(null);
    try {
      const res = await createAtomicCardFromQuestion({
        question,
        userAnswer: attempt?.selectedKeys ?? selected,
      });
      setCardNotice(
        res.created
          ? '已提炼为原子化记忆卡，可在「复习 → 记忆卡」背诵'
          : '该题已有对应记忆卡（保留原 SM-2 进度）',
      );
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setCardBusy(false);
    }
  }

  async function handleCopyAiPrompt() {
    const prompt = buildAtomicCardPrompt(question, attempt?.selectedKeys ?? selected);
    try {
      await navigator.clipboard.writeText(prompt);
      setCardNotice('已复制 AI 提炼 Prompt，粘贴给大模型后可把返回的 JSON 贴回下方入库');
      setAiPasteOpen(true);
    } catch {
      setCardNotice('复制失败，请手动展开粘贴区操作');
      setAiPasteOpen(true);
    }
  }

  async function handleImportAiJson() {
    if (!aiJsonText.trim()) return;
    setCardBusy(true);
    try {
      const res = await importAtomicCardJsonForQuestion(question, aiJsonText);
      setAiPasteOpen(false);
      setAiJsonText('');
      setCardNotice(res.created ? '已写入 AI 提炼的原子化记忆卡' : '已更新该题的原子化记忆卡');
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setCardBusy(false);
    }
  }

  const dispute = resolveDisputeMeta(question);
  const stemTextStyle = {
    fontSize: `${readingScale.stemFontPx}px`,
    lineHeight: readingScale.stemLineHeight,
    letterSpacing: '0.02em',
  };
  const optionTextStyle = {
    fontSize: `${readingScale.optionFontPx}px`,
    lineHeight: readingScale.optionLineHeight,
  };
  const useSubjectiveMaterialBox = isSubjective && caseSplit.hasLongMaterial;
  const materialParagraphs = useMemo(
    () => (useSubjectiveMaterialBox ? splitLongNarrative(caseSplit.material) : []),
    [useSubjectiveMaterialBox, caseSplit.material],
  );

  const slideEnterClass =
    enterDirection === 'next'
      ? 'lm-slide-in-right'
      : enterDirection === 'prev'
        ? 'lm-slide-in-left'
        : '';

  return (
    <>
      {/* 中间独立滚动舞台：flex-1 占满剩余空间，水平拖拽不与垂直滚动冲突 */}
      <main
        ref={stageRef}
        className="relative min-h-0 flex-1 overflow-hidden touch-pan-y"
        aria-label="作答区域"
      >
        <div ref={cardRef} className={`h-full will-change-transform ${slideEnterClass}`}>
          <div ref={scrollRef} className="h-full overflow-y-auto overscroll-y-contain">
            <div className="mx-auto max-w-2xl px-4 py-3">
              {/* 题型与辅助工具条：主观题采用收纳式两行结构，杜绝竖排折行与孤儿按钮；客观题保持原布局 */}
              {isSubjective ? (
                <div className="mb-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto">
                      <Badge tone="accent">{QUESTION_TYPE_LABELS[question.type]}</Badge>
                      {simulated ? (
                        <Badge tone="warn" title="AI 生成的模拟题，非真题；答案需人工核对">
                          模拟题
                        </Badge>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onOpenStatute()}
                        className="lm-press inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-ctl border border-line bg-card px-2.5 text-xs font-medium text-ink-2 hover:bg-surface-2"
                      >
                        查法条
                      </button>
                      <button
                        type="button"
                        aria-expanded={disputeTrayOpen}
                        onClick={() => setDisputeTrayOpen((v) => !v)}
                        className={`lm-press inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-ctl border px-2.5 text-xs font-medium transition-colors duration-[180ms] ${
                          disputeTrayOpen || question.disputed
                            ? 'border-accent/50 bg-accent-soft text-ink font-semibold'
                            : 'border-line bg-card text-ink-2 hover:bg-surface-2'
                        }`}
                      >
                        标疑
                      </button>
                    </div>
                  </div>

                  {disputeTrayOpen ? (
                    <div
                      role="group"
                      aria-label="主观题标疑状态栏"
                      className="lm-rise flex flex-wrap items-center gap-1.5 rounded-ctl border border-line bg-surface-2/70 px-2.5 py-2"
                    >
                      {(
                        [
                          { type: 'legacy_law', label: '旧法过时' },
                          { type: 'doctrine_conflict', label: '学说争议' },
                          { type: 'typo', label: '题干存疑' },
                        ] as const
                      ).map((opt) => {
                        const active = question.disputed && question.disputeType === opt.type;
                        return (
                          <button
                            key={opt.type}
                            type="button"
                            disabled={flagBusy}
                            aria-pressed={active}
                            onClick={() => {
                              if (active) {
                                void clearDisputed();
                              } else {
                                void markDisputed(opt.type);
                              }
                            }}
                            className={`lm-press inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-ctl border px-2.5 text-xs font-medium transition-colors duration-[180ms] disabled:opacity-45 ${
                              active
                                ? 'border-accent/50 bg-accent-soft text-ink font-semibold'
                                : 'border-line bg-card text-ink-2 hover:bg-surface-2'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        disabled={flagBusy}
                        onClick={() => setDisputeTrayOpen(false)}
                        className="lm-press ml-auto inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-ctl px-2 text-xs text-muted hover:text-ink"
                      >
                        取消
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="mb-2 flex flex-wrap items-center gap-1.5">
                  <Badge tone="accent">{QUESTION_TYPE_LABELS[question.type]}</Badge>
                  {isWrongbookMode ? <Badge tone="bad">错题重刷</Badge> : null}
                  {shuffleActive ? <Badge tone="neutral">乱序</Badge> : null}
                  {question.type === 'multi' || question.type === 'indefinite' ? (
                    <Badge tone="warn">多选/少选/错选均不得分</Badge>
                  ) : null}
                  {dispute ? (
                    <Badge tone={dispute.tone} title={dispute.title}>
                      {dispute.badgeLabel}
                    </Badge>
                  ) : null}
                  {simulated ? (
                    <Badge tone="warn" title="AI 生成的模拟题，非真题；答案需人工核对">
                      模拟题
                    </Badge>
                  ) : null}

                  <div className="ml-auto flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onOpenStatute()}
                      className="lm-press inline-flex h-6 shrink-0 items-center whitespace-nowrap rounded-md border border-line bg-card px-2 text-[11px] font-medium text-ink-2 hover:bg-surface-2"
                    >
                      查法条
                    </button>
                    <button
                      type="button"
                      aria-pressed={flagged}
                      onClick={toggleFlag}
                      title="只在本机标记，不写入题库"
                      className={`lm-press inline-flex h-6 shrink-0 items-center whitespace-nowrap rounded-md border px-2 text-[11px] font-medium transition-colors ${
                        flagged
                          ? 'border-warn/45 bg-warn-soft text-warn'
                          : 'border-line text-muted hover:bg-surface-2 hover:text-ink'
                      }`}
                    >
                      标疑
                    </button>
                    <DisputeButton
                      disputed={question.disputed}
                      busy={flagBusy}
                      onMark={(type) => void markDisputed(type)}
                      onClear={() => void clearDisputed()}
                    />
                  </div>
                </div>
              )}

              {/* 题干区：去冗余外框，自动分段 + 末尾设问剥离高亮 */}
              {useSubjectiveMaterialBox ? (
                <div className="space-y-2.5">
                  <section aria-label="案情材料" className="border-b border-line pb-2.5">
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-medium text-ink-2">案情材料</span>
                        <span className="tabular-nums text-muted">
                          {caseSplit.material.length} 字
                        </span>
                      </div>
                      <button
                        type="button"
                        aria-expanded={!materialCollapsed}
                        onClick={() => setMaterialCollapsed((v) => !v)}
                        className="rounded px-2 py-0.5 text-xs font-medium text-accent transition-colors hover:bg-accent-soft motion-reduce:transition-none"
                      >
                        {materialCollapsed ? '展开材料' : '折叠材料'}
                      </button>
                    </div>
                    {materialCollapsed ? (
                      <p className="line-clamp-1 text-xs text-muted">{caseSplit.material}</p>
                    ) : (
                      /* 完整流式展示全部案情正文，移除固定 max-h-48 嵌套裁剪，避免长案情在句中被截断 */
                      <div className="space-y-2.5 text-ink" style={stemTextStyle}>
                        {materialParagraphs.map((p, i) => (
                          <p key={i} className="lm-prose whitespace-pre-wrap">
                            <LinkedLegalText
                              text={p}
                              onOpenStatute={onOpenStatute}
                              highlightActors={highlightActors}
                            />
                          </p>
                        ))}
                      </div>
                    )}
                  </section>

                  {caseSplit.prompt ? (
                    <h1
                      className="rounded-lg border-l-[3px] border-accent/65 bg-accent-soft/55 px-3 py-1.5 font-sans font-semibold whitespace-pre-wrap text-ink"
                      style={stemTextStyle}
                    >
                      <LinkedLegalText
                        text={caseSplit.prompt}
                        onOpenStatute={onOpenStatute}
                        highlightActors={highlightActors}
                      />
                    </h1>
                  ) : (
                    <span className="text-xs text-muted">请结合上方案情材料作答</span>
                  )}
                </div>
              ) : (
                <div className="space-y-2.5" style={stemTextStyle}>
                  {structuredStem.narrativeParagraphs.length > 0 ? (
                    <div className="space-y-2.5 text-ink">
                      {structuredStem.narrativeParagraphs.map((para, idx) => (
                        <p key={idx} className="lm-prose whitespace-pre-wrap">
                          <LinkedLegalText
                            text={para}
                            onOpenStatute={onOpenStatute}
                            highlightActors={highlightActors}
                          />
                        </p>
                      ))}
                    </div>
                  ) : null}

                  {structuredStem.prompt ? (
                    <h1 className="rounded-lg border-l-[3px] border-accent/65 bg-accent-soft/55 px-3 py-1.5 font-sans font-semibold whitespace-pre-wrap text-ink">
                      <LinkedLegalText
                        text={structuredStem.prompt}
                        onOpenStatute={onOpenStatute}
                        highlightActors={highlightActors}
                      />
                    </h1>
                  ) : null}
                </div>
              )}

              {/* 客观题选项区：题干与选项间距 14px，选项间距 8px，卡片内边距 10px 12px */}
              {!isSubjective ? (
                <>
                  <ul className="mt-[14px] space-y-[8px]">
                    {displayOptions.map((o) => {
                      const isSelected = selected.includes(o.originalKey);
                      const isEliminated =
                        !feedback && !attempt && eliminated.includes(o.originalKey);
                      const isCorrect = feedback?.correctKeys.includes(o.originalKey) ?? false;
                      const isWrongPick = feedback !== null && isSelected && !isCorrect;
                      const animateCorrect =
                        justSubmitted && feedback?.verdict === 'correct' && isCorrect;
                      const animateWrong = justSubmitted && isWrongPick;
                      const canEliminate =
                        !busy && !attempt && feedback === null && question.type !== 'tf';

                      return (
                        <li
                          key={o.originalKey}
                          className={`flex items-stretch rounded-ctl border transition-all duration-[180ms] ${
                            isCorrect
                              ? 'border-good/60 bg-good/10'
                              : isWrongPick
                                ? `${animateWrong ? 'lm-shake ' : ''}border-bad bg-bad/10 ring-1 ring-bad/30`
                                : isSelected
                                  ? 'border-accent bg-accent-soft'
                                  : isEliminated
                                    ? 'border-line bg-surface opacity-45'
                                    : 'border-line bg-surface hover:border-line-strong hover:bg-surface-2/50'
                          }`}
                        >
                          <button
                            type="button"
                            disabled={busy || Boolean(attempt) || feedback !== null}
                            onClick={() => choose(o.originalKey)}
                            onContextMenu={(e) => {
                              if (!canEliminate) return;
                              e.preventDefault();
                              toggleEliminate(o.originalKey);
                            }}
                            className="lm-press flex min-w-0 flex-1 items-start gap-2.5 px-[12px] py-[10px] text-left disabled:cursor-default"
                            style={optionTextStyle}
                          >
                            <span
                              className={`mt-[1px] flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold transition-colors ${
                                isCorrect
                                  ? `${animateCorrect ? 'lm-badge-pop ' : ''}border-good bg-good text-white`
                                  : isWrongPick
                                    ? 'border-bad bg-bad text-white'
                                    : isSelected
                                      ? 'border-accent bg-accent text-on-accent'
                                      : 'border-line text-muted'
                              }`}
                            >
                              {isCorrect ? (
                                <Icon name="check" className="h-3.5 w-3.5" />
                              ) : isWrongPick ? (
                                <Icon name="cross" className="h-3.5 w-3.5" />
                              ) : (
                                o.displayKey
                              )}
                            </span>
                            <span
                              className={`min-w-0 flex-1 whitespace-pre-wrap text-ink ${
                                isEliminated ? 'line-through text-muted' : ''
                              }`}
                            >
                              <LinkedLegalText text={o.text} highlightActors={highlightActors} />
                            </span>
                          </button>
                          {canEliminate ? (
                            <button
                              type="button"
                              aria-pressed={isEliminated}
                              aria-label={
                                isEliminated
                                  ? `取消排除选项 ${o.displayKey}`
                                  : `排除选项 ${o.displayKey}`
                              }
                              title={isEliminated ? '取消排除' : '划掉排除此项'}
                              onClick={() => toggleEliminate(o.originalKey)}
                              className="flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center border-l border-line/50 text-[15px] text-faint/75 transition-colors duration-[180ms] hover:text-muted"
                            >
                              ×
                            </button>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>

                  {feedback ? (
                    <div
                      ref={feedbackRef}
                      className={`lm-rise mt-3.5 rounded-card border px-3.5 py-3 ${
                        feedback.verdict === 'correct'
                          ? 'border-good/40 bg-good/5'
                          : feedback.verdict === 'partial'
                            ? 'border-warn/40 bg-warn/5'
                            : 'border-bad/40 bg-bad/5'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="flex items-center gap-1.5 text-sm font-medium">
                          <Icon
                            name={
                              feedback.verdict === 'correct'
                                ? 'check'
                                : feedback.verdict === 'partial'
                                  ? 'more'
                                  : 'cross'
                            }
                            className={`h-4 w-4 shrink-0 ${
                              feedback.verdict === 'correct'
                                ? 'text-good'
                                : feedback.verdict === 'partial'
                                  ? 'text-warn'
                                  : 'text-bad'
                            }`}
                          />
                          <span
                            className={
                              feedback.verdict === 'correct'
                                ? 'text-good'
                                : feedback.verdict === 'partial'
                                  ? 'text-warn'
                                  : 'text-bad'
                            }
                          >
                            {verdictText}
                          </span>
                        </p>
                        <p className="text-xs">
                          <span className="text-muted">正解 </span>
                          <span className="font-semibold text-good">
                            {mapOriginalKeysToDisplay(feedback.correctKeys, displayOptions).join(
                              '、',
                            ) || '—'}
                          </span>
                          {attempt && attempt.selectedKeys.length > 0 ? (
                            <>
                              <span className="ml-2 text-muted">你选 </span>
                              <span className="font-semibold text-ink">
                                {mapOriginalKeysToDisplay(
                                  attempt.selectedKeys,
                                  displayOptions,
                                ).join('、')}
                              </span>
                            </>
                          ) : null}
                        </p>
                      </div>

                      {uncertain && feedback.verdict === 'correct' ? (
                        <p className="mt-2 rounded-ctl border border-warn/30 bg-warn-soft px-2.5 py-1.5 text-xs text-warn">
                          已标记「不确定（蒙题）」：本题虽答对，仍已加入错题重刷池并生成 SM-2
                          记忆卡。
                        </p>
                      ) : null}

                      <AnalysisTabs
                        key={question.id}
                        question={question}
                        displayOptions={displayOptions}
                        correctOriginalKeys={feedback.correctKeys}
                        selectedOriginalKeys={attempt?.selectedKeys ?? []}
                        scale={readingScale}
                        highlightActors={highlightActors}
                        onOpenStatute={onOpenStatute}
                      />

                      {feedback.verdict !== 'correct' || uncertain ? (
                        <div className="mt-3 space-y-2 border-t border-line/60 pt-2.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={cardBusy}
                              onClick={() => void handleDistillObjectiveCard()}
                              className={`${btn.outline} py-1.5 text-xs`}
                            >
                              {cardBusy ? '正在提炼…' : '提炼为记忆卡'}
                            </button>
                            <button
                              type="button"
                              disabled={cardBusy}
                              onClick={() => void handleCopyAiPrompt()}
                              className="rounded-ctl border border-line px-2.5 py-1.5 text-xs text-muted hover:border-accent/40 hover:text-ink"
                            >
                              复制 AI 提炼 Prompt
                            </button>
                          </div>
                          {cardNotice ? (
                            <p role="status" className="text-xs text-good">
                              {cardNotice}
                            </p>
                          ) : null}
                          {aiPasteOpen ? (
                            <div className="space-y-2 rounded-ctl border border-line bg-surface p-2.5">
                              <textarea
                                rows={4}
                                value={aiJsonText}
                                onChange={(e) => setAiJsonText(e.target.value)}
                                placeholder="粘贴 AI 返回的原子化记忆卡 JSON（含 frontTitle / backRule / pitfallNote）…"
                                className="w-full rounded border border-line bg-card px-2.5 py-1.5 font-mono text-xs text-ink"
                              />
                              <div className="flex justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAiPasteOpen(false);
                                    setAiJsonText('');
                                  }}
                                  className="text-xs text-muted"
                                >
                                  收起
                                </button>
                                <button
                                  type="button"
                                  disabled={cardBusy || !aiJsonText.trim()}
                                  onClick={() => void handleImportAiJson()}
                                  className="rounded bg-accent px-2.5 py-1 text-xs font-medium text-on-accent disabled:opacity-50"
                                >
                                  解析并保存卡片
                                </button>
                              </div>
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </>
              ) : (
                /* 主观题分支 */
                <div className="mt-[14px] space-y-3.5">
                  {!attempt ? (
                    !evaluating ? (
                      <div className="space-y-2">
                        <label
                          htmlFor="subjective-draft"
                          className="block text-xs font-medium text-ink-2"
                        >
                          {question.type === 'recite'
                            ? '默写条文（背完进入逐点自评）：'
                            : '主观题作答草稿（写下你的作答，完成后进入逐点自评）：'}
                        </label>
                        <textarea
                          id="subjective-draft"
                          rows={7}
                          value={draftAnswer}
                          onChange={(e) => setDraftAnswer(e.target.value)}
                          placeholder="在此写下你的作答：案例题写结论、依据与说理；法条背诵题默写条文（作答文本仅供本人比对自评，不作系统存档）..."
                          className="w-full resize-none rounded-ctl border border-line bg-surface p-3 text-sm leading-relaxed text-ink placeholder:text-muted focus:border-accent focus:outline-none"
                        />
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {question.rubric ? (
                          <RubricPanel
                            rubric={question.rubric}
                            verdicts={subjectiveVerdicts}
                            onChange={setSubjectiveVerdicts}
                            draftText={draftAnswer}
                            evaluatedIds={evaluatedPointIds}
                            onMarkEvaluated={(pointId) =>
                              setEvaluatedPointIds((prev) => {
                                if (prev.has(pointId)) return prev;
                                const next = new Set(prev);
                                next.add(pointId);
                                return next;
                              })
                            }
                          />
                        ) : (
                          <p className="text-xs text-bad">此题缺少采分点配置</p>
                        )}
                      </div>
                    )
                  ) : null}

                  {rubricFeedback ? (
                    <div ref={feedbackRef} className="space-y-3.5">
                      <div
                        className={`lm-rise rounded-card border px-3.5 py-3 text-sm ${
                          rubricFeedback.verdict === 'correct'
                            ? 'border-good/40 bg-good/5'
                            : rubricFeedback.verdict === 'partial'
                              ? 'border-warn/40 bg-warn/5'
                              : rubricFeedback.verdict === 'unanswered'
                                ? 'border-line bg-surface-2'
                                : 'border-bad/40 bg-bad/5'
                        }`}
                      >
                        <p className="flex items-center gap-2 font-medium">
                          <Icon
                            name={
                              rubricFeedback.verdict === 'correct'
                                ? 'check'
                                : rubricFeedback.verdict === 'partial'
                                  ? 'more'
                                  : 'cross'
                            }
                            className={`h-4 w-4 shrink-0 ${
                              rubricFeedback.verdict === 'correct'
                                ? 'text-good'
                                : rubricFeedback.verdict === 'partial'
                                  ? 'text-warn'
                                  : 'text-bad'
                            }`}
                          />
                          <span
                            className={
                              rubricFeedback.verdict === 'correct'
                                ? 'text-good'
                                : rubricFeedback.verdict === 'partial'
                                  ? 'text-warn'
                                  : 'text-bad'
                            }
                          >
                            {verdictText}
                          </span>
                          {question.rubric ? (
                            <span className="ml-auto text-xs font-normal text-muted tabular-nums">
                              实得分：{rubricFeedback.rawScore} / {question.rubric.maxScore} 分（
                              {Math.round(rubricFeedback.scoreAwarded * 100)}%）
                            </span>
                          ) : null}
                        </p>
                        {question.analysis ? (
                          <div className="mt-2.5 border-t border-line/60 pt-2 text-xs leading-relaxed whitespace-pre-wrap text-ink-2">
                            <span className="mb-0.5 block font-medium text-ink">参考解析：</span>
                            <LinkedLegalText
                              text={question.analysis}
                              onOpenStatute={onOpenStatute}
                              highlightActors={highlightActors}
                            />
                          </div>
                        ) : null}
                      </div>

                      {question.rubric &&
                      rubricFeedback.verdict !== 'unanswered' &&
                      rubricFeedback.verdict !== 'invalid' ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={cardBusy}
                            onClick={() => void handleBuildSubjectiveCards()}
                            className={`${btn.outline} py-1.5 text-xs`}
                          >
                            {cardBusy ? '正在制卡…' : '将缺失段落制卡'}
                          </button>
                          {cardNotice ? (
                            <span role="status" className="text-xs text-good">
                              {cardNotice}
                            </span>
                          ) : (
                            <span className="text-xs text-muted">
                              仅针对未满分段落生成 SM-2 记忆卡
                            </span>
                          )}
                        </div>
                      ) : null}

                      {question.rubric ? (
                        <RubricBreakdown
                          rubric={question.rubric}
                          verdicts={attempt?.rubricVerdicts ?? []}
                        />
                      ) : null}
                    </div>
                  ) : null}
                </div>
              )}

              {error ? <p className="mt-3 text-xs text-bad">{error}</p> : null}

              {session.config.instantFeedback ? null : (
                <p className="mt-3 text-[11.5px] text-muted">
                  考试模式：作答即记录，不显示对错，交卷后统一核分。
                </p>
              )}
            </div>
          </div>
        </div>
      </main>

      {/* 底部固定操作栏：基础高度 56px + env(safe-area-inset-bottom)，所有按钮撑足 M3 48px×48px 热区 */}
      <footer className="z-20 shrink-0 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md">
        <div className="mx-auto flex min-h-[56px] max-w-2xl items-center gap-1 px-2">
          {/* 左侧：答题卡 + 不确定 ? + 单选点击即提交快捷开关 */}
          <div className="flex shrink-0 items-center">
            <button
              type="button"
              onClick={onOpenSheet}
              aria-label={`答题卡，已答 ${answeredCount} 题`}
              className="lm-press inline-flex min-h-[48px] min-w-[48px] items-center justify-center px-0.5 md:hidden"
            >
              <span className="inline-flex h-9 items-center gap-1 rounded-ctl border border-line bg-card px-2 text-xs font-medium whitespace-nowrap text-ink-2 hover:bg-surface-2">
                <Icon name="bank" className="h-3.5 w-3.5 text-muted" />
                <span>答题卡</span>
              </span>
            </button>

            <button
              type="button"
              aria-pressed={uncertain}
              disabled={uncertainBusy}
              onClick={() => void handleToggleUncertain()}
              title="勾选后即使答对也会加入错题重刷池并生成 SM-2 记忆卡"
              className="lm-press inline-flex min-h-[48px] min-w-[48px] items-center justify-center px-0.5"
            >
              <span
                className={`inline-flex h-9 items-center gap-0.5 rounded-ctl border px-2 text-xs font-medium whitespace-nowrap transition-colors duration-[180ms] ${
                  uncertain
                    ? 'border-warn/60 bg-warn-soft text-warn font-semibold'
                    : 'border-line bg-card text-ink-2 hover:bg-surface-2'
                }`}
              >
                <span>不确定</span>
                <span className="font-bold">?</span>
              </span>
            </button>

            {question.type === 'single' ? (
              <button
                type="button"
                role="switch"
                aria-checked={quickSubmit}
                onClick={onToggleQuickSubmit}
                title="单选点击即提交：开启后点选选项立刻判分"
                className="lm-press inline-flex min-h-[48px] min-w-[48px] items-center justify-center px-0.5"
              >
                <span
                  className={`inline-flex h-9 items-center gap-1 rounded-ctl border px-2 text-[11.5px] font-medium whitespace-nowrap transition-colors duration-[180ms] ${
                    quickSubmit
                      ? 'border-accent/50 bg-accent-soft text-accent font-semibold'
                      : 'border-line bg-card text-muted hover:text-ink'
                  }`}
                >
                  <span
                    className={`inline-block h-1.5 w-1.5 rounded-full ${
                      quickSubmit ? 'bg-accent' : 'bg-surface-3'
                    }`}
                  />
                  <span>即交</span>
                </span>
              </button>
            ) : null}
          </div>

          {/* 右侧：主操作按钮（未作答显示「确认提交」，判分后原地平滑切换为「下一题 →」，热区 >= 48px） */}
          <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-1.5 pr-1">
            {feedback || rubricFeedback ? (
              <button
                key="cta-next"
                type="button"
                onClick={onNext}
                className={`${btn.primary} lm-cta-swap min-h-[48px] min-w-[48px] w-full max-w-[180px] py-0 text-[13.5px] whitespace-nowrap`}
              >
                <span>{isLast ? '完成并交卷' : '下一题'}</span>
                {isLast ? null : <Icon name="arrowRight" className="h-4 w-4" />}
              </button>
            ) : isSubjective ? (
              !evaluating ? (
                <>
                  <button
                    type="button"
                    disabled={busy || Boolean(attempt)}
                    onClick={() => void submitSubjective([])}
                    className={`${btn.outline} min-h-[48px] min-w-[48px] px-2.5 py-0 text-xs whitespace-nowrap`}
                  >
                    跳过
                  </button>
                  <button
                    type="button"
                    disabled={busy || Boolean(attempt)}
                    onClick={() => setEvaluating(true)}
                    className={`${btn.primary} min-h-[48px] min-w-[48px] flex-1 max-w-[160px] py-0 text-[13px] whitespace-nowrap`}
                  >
                    进入逐点自评
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={busy || Boolean(attempt)}
                    onClick={() => setEvaluating(false)}
                    className={`${btn.outline} min-h-[48px] min-w-[48px] px-2.5 py-0 text-xs whitespace-nowrap`}
                  >
                    改草稿
                  </button>
                  <button
                    type="button"
                    disabled={busy || Boolean(attempt)}
                    onClick={() => void submitSubjective(subjectiveVerdicts)}
                    className={`${btn.primary} min-h-[48px] min-w-[48px] flex-1 max-w-[160px] py-0 text-[13px] whitespace-nowrap`}
                  >
                    {busy ? '提交中…' : '提交自评结果'}
                  </button>
                </>
              )
            ) : (
              <button
                key="cta-submit"
                type="button"
                disabled={busy || Boolean(attempt) || selected.length === 0}
                onClick={() => void submit(selected)}
                className={`${btn.primary} lm-cta-swap min-h-[48px] min-w-[48px] w-full max-w-[180px] py-0 text-[13.5px] whitespace-nowrap`}
              >
                {attempt ? '已作答' : busy ? '提交中…' : '确认提交'}
              </button>
            )}
          </div>
        </div>
      </footer>
    </>
  );
}

export default function PracticeSession() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const [index, setIndex] = useState(0);
  const [enterDirection, setEnterDirection] = useState<SwipeDirection | null>(null);
  const [busy, setBusy] = useState(false);
  const [stamping, setStamping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [statuteOpen, setStatuteOpen] = useState(false);
  const [statuteLookup, setStatuteLookup] = useState<{ law?: string; query?: string }>({});
  const [exitOpen, setExitOpen] = useState(false);
  const [submitConfirmOpen, setSubmitConfirmOpen] = useState(false);
  const [aaOpen, setAaOpen] = useState(false);
  const [readingDensity, setReadingDensity] = useState<ReadingDensity>(() => loadReadingDensity());
  const [highlightActors, setHighlightActors] = useState<boolean>(() => loadHighlightActors());
  const [pendingSelection, setPendingSelection] = useState(false);
  const [quickSubmit, setQuickSubmit] = useState(
    () => localStorage.getItem(QUICK_SUBMIT_KEY) === '1',
  );
  const [hapticEnabled, setHapticEnabled] = useState<boolean>(() => loadHapticEnabled());
  const [topToast, setTopToast] = useState<string | null>(null);
  const [streakBadge, setStreakBadge] = useState<number | null>(null);

  const streakRef = useRef(0);
  const questionsLenRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);
  const streakTimerRef = useRef<number | null>(null);
  const stampImpactTimerRef = useRef<number | null>(null);
  const stampDoneTimerRef = useRef<number | null>(null);
  const stampSkipResolverRef = useRef<(() => void) | null>(null);

  const readingScale = READING_SCALES[readingDensity];

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      if (streakTimerRef.current !== null) window.clearTimeout(streakTimerRef.current);
      if (stampImpactTimerRef.current !== null) window.clearTimeout(stampImpactTimerRef.current);
      if (stampDoneTimerRef.current !== null) window.clearTimeout(stampDoneTimerRef.current);
    };
  }, []);

  // 全局 C 快捷键一键切换打开/关闭「法典速查抽屉」（严格判断焦点不在输入框中）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (sheetOpen || exitOpen || submitConfirmOpen || stamping) return;
      if (isTypingInEditable(e)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key.toUpperCase() === 'C') {
        e.preventDefault();
        setAaOpen(false);
        setStatuteOpen((prev) => {
          if (!prev) setStatuteLookup({});
          return !prev;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sheetOpen, exitOpen, submitConfirmOpen, stamping]);

  const showTopToast = useCallback((message: string) => {
    setTopToast(message);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setTopToast(null);
      toastTimerRef.current = null;
    }, 1700);
  }, []);

  const handleVerdictRecorded = useCallback((verdict: Attempt['verdict']) => {
    setError(null);
    if (verdict === 'correct') {
      streakRef.current += 1;
      if (streakRef.current >= 3) {
        const count = streakRef.current;
        setStreakBadge(count);
        if (streakTimerRef.current !== null) window.clearTimeout(streakTimerRef.current);
        streakTimerRef.current = window.setTimeout(() => {
          setStreakBadge(null);
          streakTimerRef.current = null;
        }, 1200);
      }
    } else {
      streakRef.current = 0;
      setStreakBadge(null);
    }
  }, []);

  const handleBoundaryHit = useCallback(
    (edge: 'start' | 'end') => {
      showTopToast(edge === 'start' ? '已经是第一题了' : '已经是最后一题，可点击右上角「交卷」');
    },
    [showTopToast],
  );

  const handleSwipeCommit = useCallback((direction: SwipeDirection) => {
    setEnterDirection(direction);
    setIndex((i) =>
      direction === 'next' ? Math.min(Math.max(0, questionsLenRef.current - 1), i + 1) : Math.max(0, i - 1),
    );
  }, []);

  function handleChangeDensity(next: ReadingDensity) {
    setReadingDensity(next);
    saveReadingDensity(next);
  }

  function handleToggleHighlightActors() {
    setHighlightActors((prev) => {
      const next = !prev;
      saveHighlightActors(next);
      return next;
    });
  }

  function openStatuteDrawer(target?: StatuteRefTarget) {
    setAaOpen(false);
    if (target) {
      setStatuteLookup({ law: target.filterLaw, query: target.searchQuery });
    } else {
      setStatuteLookup({});
    }
    setStatuteOpen(true);
  }

  const detail = useLiveQuery(
    () =>
      sessionId
        ? getSessionDetail(sessionId).catch(() => null)
        : Promise.resolve(null),
    [sessionId],
  );

  if (!sessionId) return null;
  if (detail === undefined) {
    return (
      <div className="fixed inset-0 flex h-[100dvh] items-center justify-center bg-paper text-sm text-muted">
        加载中…
      </div>
    );
  }
  if (detail === null) {
    return (
      <div className="mx-auto max-w-2xl p-6">
        <p className="text-sm text-bad">会话不存在：{sessionId}</p>
        <Link to="/practice" className="mt-4 inline-block text-sm text-accent hover:underline">
          返回练习
        </Link>
      </div>
    );
  }

  const activeSessionId: string = sessionId;
  const { session, questions, attempts } = detail;
  questionsLenRef.current = questions.length;
  const safeIndex = Math.min(index, Math.max(0, questions.length - 1));
  const question = questions[safeIndex];
  const attempt = attempts.find((a) => a.questionId === question?.id);
  const answered = attempts.length;
  const unansweredCount = Math.max(0, questions.length - answered);
  const sheetItems = questions.map((q, i) => ({
    index: i,
    verdict: attempts.find((a) => a.questionId === q.id)?.verdict ?? null,
  }));

  function handleSkipStamp() {
    if (stampDoneTimerRef.current !== null) {
      window.clearTimeout(stampDoneTimerRef.current);
      stampDoneTimerRef.current = null;
    }
    const resolve = stampSkipResolverRef.current;
    stampSkipResolverRef.current = null;
    resolve?.();
  }

  async function runFinishWithStamp() {
    if (busy || stamping) return;
    setSubmitConfirmOpen(false);
    setExitOpen(false);
    setAaOpen(false);
    setBusy(true);

    // 减少动态效果：跳过 400ms 印章缩放过场，直接触觉提示并跳转成绩页
    if (prefersReducedMotion()) {
      haptic(40);
      try {
        await finishSession(activeSessionId);
        navigate(`/practice/result/${activeSessionId}`);
      } catch (e) {
        setBusy(false);
        setError(e instanceof Error ? e.message : String(e));
      }
      return;
    }

    setStamping(true);

    // 印章落定瞬间触发 haptic(40)
    stampImpactTimerRef.current = window.setTimeout(() => {
      haptic(40);
      stampImpactTimerRef.current = null;
    }, STAMP_IMPACT_MS);

    try {
      const waitStamp = new Promise<void>((resolve) => {
        stampSkipResolverRef.current = resolve;
        stampDoneTimerRef.current = window.setTimeout(() => {
          stampDoneTimerRef.current = null;
          stampSkipResolverRef.current = null;
          resolve();
        }, STAMP_TOTAL_MS);
      });
      await Promise.all([finishSession(activeSessionId), waitStamp]);
      navigate(`/practice/result/${activeSessionId}`);
    } catch (e) {
      if (stampImpactTimerRef.current !== null) window.clearTimeout(stampImpactTimerRef.current);
      if (stampDoneTimerRef.current !== null) window.clearTimeout(stampDoneTimerRef.current);
      stampSkipResolverRef.current = null;
      setStamping(false);
      setBusy(false);
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  function goPrev() {
    if (safeIndex <= 0) return;
    setEnterDirection('prev');
    setIndex((i) => Math.max(0, i - 1));
  }

  function goNext() {
    if (safeIndex >= questions.length - 1) {
      void runFinishWithStamp();
      return;
    }
    setEnterDirection('next');
    setIndex((i) => i + 1);
  }

  function handleJump(targetIndex: number) {
    setEnterDirection(targetIndex > safeIndex ? 'next' : targetIndex < safeIndex ? 'prev' : null);
    setIndex(targetIndex);
  }

  function handleExit() {
    if (pendingSelection) {
      setExitOpen(true);
      return;
    }
    navigate('/practice');
  }

  function discardAndExit() {
    setExitOpen(false);
    navigate('/practice');
  }

  function toggleQuickSubmit() {
    const next = !quickSubmit;
    localStorage.setItem(QUICK_SUBMIT_KEY, next ? '1' : '0');
    setQuickSubmit(next);
    showTopToast(next ? '已开启单选点击即提交' : '已关闭单选点击即提交');
  }

  function toggleHapticEnabled() {
    const next = !hapticEnabled;
    saveHapticEnabled(next);
    setHapticEnabled(next);
    if (next) haptic(10);
    showTopToast(next ? '已开启触感震动' : '已关闭触感震动');
  }

  if (!question) {
    return (
      <div className="mx-auto max-w-2xl p-6">
        <p className="text-sm text-bad">该会话没有题目。</p>
        <Link to="/practice" className="mt-4 inline-block text-sm text-accent hover:underline">
          返回练习
        </Link>
      </div>
    );
  }

  const modalsOpen =
    sheetOpen || statuteOpen || exitOpen || submitConfirmOpen || aaOpen || stamping;

  return (
    <div
      data-testid="practice-shell"
      className="fixed inset-0 flex h-[100dvh] flex-col overflow-hidden bg-paper pt-[env(safe-area-inset-top)]"
    >
      {/* 顶部固定栏：严格 48px，左题号+细进度条+连斩徽章，右 Aa / 人物标色 / 胶囊「交卷」（均撑足 M3 48px×48px 热区） */}
      <header className="relative z-20 shrink-0 border-b border-line bg-paper/95 backdrop-blur-md">
        <div className="mx-auto flex h-12 max-w-2xl items-center justify-between gap-1 px-1 md:max-w-6xl md:px-4">
          <div className="flex min-w-0 items-center">
            <button
              type="button"
              disabled={busy || stamping}
              onClick={handleExit}
              aria-label="退出练习"
              className="lm-press flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center rounded-lg text-ink-2 hover:bg-surface-2"
            >
              <Icon name="chevronLeft" className="h-[18px] w-[18px]" />
            </button>

            <div className="flex min-w-0 flex-col justify-center">
              <div className="flex items-center gap-1.5 leading-none">
                <span className="text-[13px] font-semibold text-ink tabular-nums">
                  {safeIndex + 1}/{questions.length}
                </span>
                <QuestionTimer key={question.id} compact />
              </div>
              <div
                aria-hidden="true"
                className="mt-1.5 h-[3px] w-20 overflow-hidden rounded-full bg-surface-3 sm:w-32"
              >
                <div
                  className="h-full rounded-full bg-accent transition-[width] duration-[200ms] ease-out"
                  style={{ width: `${Math.round(((safeIndex + 1) / questions.length) * 100)}%` }}
                />
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center">
            <button
              type="button"
              aria-expanded={aaOpen}
              aria-label="阅读排版偏好"
              onClick={() => setAaOpen((v) => !v)}
              className="lm-press inline-flex min-h-[48px] min-w-[48px] items-center justify-center px-0.5"
            >
              <span
                className={`inline-flex h-8 min-w-[34px] items-center justify-center rounded-lg border px-2 text-xs font-semibold tracking-tight transition-colors duration-[180ms] ${
                  aaOpen
                    ? 'border-accent bg-accent-soft text-accent'
                    : 'border-line bg-card text-ink-2 hover:bg-surface-2'
                }`}
              >
                Aa
              </span>
            </button>

            <button
              type="button"
              role="switch"
              aria-checked={highlightActors}
              aria-label="人物标色"
              title="为案情中的甲、乙、丙、丁添加轻量胶囊底纹"
              onClick={handleToggleHighlightActors}
              className="lm-press inline-flex min-h-[48px] min-w-[48px] items-center justify-center px-0.5"
            >
              <span
                className={`inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-lg border px-2.5 text-[11.5px] transition-colors duration-[180ms] ${
                  highlightActors
                    ? 'border-accent/50 bg-accent-soft font-semibold text-ink'
                    : 'border-line bg-card font-normal text-muted hover:text-ink'
                }`}
              >
                标色
              </span>
            </button>

            <button
              type="button"
              disabled={busy || stamping}
              onClick={() => {
                setAaOpen(false);
                setSubmitConfirmOpen(true);
              }}
              className="lm-press inline-flex min-h-[48px] min-w-[48px] items-center justify-center px-1 disabled:opacity-50"
            >
              <span className="inline-flex h-8 items-center justify-center rounded-full bg-accent px-3 text-xs font-semibold whitespace-nowrap text-on-accent shadow-xs hover:bg-accent-hover">
                交卷
              </span>
            </button>
          </div>
        </div>

        {/* 顶部 Aa 阅读偏好轻量浮层 */}
        {aaOpen ? (
          <>
            <div
              className="fixed inset-0 z-30"
              aria-hidden="true"
              onClick={() => setAaOpen(false)}
            />
            <div
              role="dialog"
              aria-label="阅读偏好"
              className="lm-rise absolute top-12 right-3 z-40 w-64 rounded-card border border-line bg-card p-3.5 shadow-pop"
            >
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold text-ink">阅读密度</span>
                <span className="text-[11px] text-faint">实时生效</span>
              </div>
              <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="阅读密度">
                {READING_DENSITY_LIST.map((d) => {
                  const item = READING_SCALES[d];
                  const active = readingDensity === d;
                  return (
                    <button
                      key={d}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => handleChangeDensity(d)}
                      className={`lm-press rounded-ctl border py-2 text-center text-xs font-medium transition-colors ${
                        active
                          ? 'border-accent bg-accent-soft text-accent font-semibold'
                          : 'border-line bg-surface text-ink-2 hover:bg-surface-2'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
              <p className="mt-2 text-[11px] text-muted">
                {readingScale.desc} · 行高 {readingScale.stemLineHeight}
              </p>
              <div className="mt-3 flex items-center justify-between border-t border-line pt-2.5">
                <div>
                  <p className="text-xs font-medium text-ink">单选点击即提交</p>
                  <p className="text-[10.5px] text-faint">点选后自动判分</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={quickSubmit}
                  onClick={toggleQuickSubmit}
                  className={`lm-press inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-full px-1 text-[11px] font-medium transition-colors`}
                >
                  <span
                    className={`rounded-full border px-2.5 py-1 ${
                      quickSubmit
                        ? 'border-accent bg-accent text-on-accent'
                        : 'border-line bg-surface text-muted'
                    }`}
                  >
                    {quickSubmit ? '已开启' : '已关闭'}
                  </span>
                </button>
              </div>
              <div className="mt-1 flex items-center justify-between border-t border-line/60 pt-2">
                <div>
                  <p className="text-xs font-medium text-ink">触感震动</p>
                  <p className="text-[10.5px] text-faint">切题与答对答错震动反馈</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={hapticEnabled}
                  aria-label="触感震动"
                  onClick={toggleHapticEnabled}
                  className="lm-press inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-full px-1 text-[11px] font-medium transition-colors"
                >
                  <span
                    className={`rounded-full border px-2.5 py-1 ${
                      hapticEnabled
                        ? 'border-accent bg-accent text-on-accent'
                        : 'border-line bg-surface text-muted'
                    }`}
                  >
                    {hapticEnabled ? '已开启' : '已关闭'}
                  </span>
                </button>
              </div>
            </div>
          </>
        ) : null}
      </header>

      {/* 连续答对 ≥ 3 题浮现的不占文档流「N 连斩」轻徽章（1.2s 自动淡出，不撑开顶栏） */}
      {streakBadge !== null ? (
        <div
          key={`streak-${streakBadge}`}
          role="status"
          aria-live="polite"
          className="lm-streak-pop pointer-events-none fixed top-[54px] left-12 z-20 inline-flex items-center rounded-full bg-accent px-2.5 py-1 text-[11px] leading-none font-bold whitespace-nowrap text-on-accent tabular-nums shadow-pop"
        >
          {streakBadge} 连斩
        </div>
      ) : null}

      {/* 顶部轻量提示 Toast（首末题滑动边界阻尼 / 快刷切换） */}
      {topToast ? (
        <div
          role="status"
          aria-live="polite"
          className="lm-toast-top pointer-events-none fixed top-[calc(env(safe-area-inset-top)+56px)] left-1/2 z-40 max-w-[calc(100vw-32px)] -translate-x-1/2 rounded-full bg-ink/92 px-3.5 py-1.5 text-xs font-medium whitespace-nowrap text-paper shadow-pop"
        >
          {topToast}
        </div>
      ) : null}

      {/* 主工作区：<768px 保持安卓 100dvh 紧凑单栏；>=768px 自动切换为左作答区 + 右常驻答题卡与快捷键双栏 */}
      <div className="mx-auto flex min-h-0 w-full flex-1 md:max-w-6xl">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <QuestionPanel
            key={question.id}
            question={question}
            session={session}
            attempt={attempt}
            index={safeIndex}
            total={questions.length}
            hasPrev={safeIndex > 0}
            answeredCount={answered}
            quickSubmit={quickSubmit}
            readingScale={readingScale}
            highlightActors={highlightActors}
            enterDirection={enterDirection}
            error={error}
            onToggleQuickSubmit={toggleQuickSubmit}
            onSelectionDirtyChange={setPendingSelection}
            onPrev={goPrev}
            onNext={goNext}
            onOpenSheet={() => {
              setAaOpen(false);
              setSheetOpen(true);
            }}
            onOpenStatute={openStatuteDrawer}
            onSwipeCommit={handleSwipeCommit}
            onBoundaryHit={handleBoundaryHit}
            onVerdictRecorded={handleVerdictRecorded}
            onError={setError}
            hotkeysDisabled={modalsOpen}
            gesturesDisabled={modalsOpen}
          />
        </div>

        {/* 宽屏（>= 768px）常驻右侧栏：答题卡网格 + 快捷键小提示 */}
        <aside
          data-testid="practice-desktop-sidebar"
          aria-label="答题卡与快捷键"
          className="hidden min-h-0 shrink-0 flex-col border-l border-line bg-surface/65 md:flex md:w-[288px] lg:w-[316px]"
        >
          <div className="flex shrink-0 items-center justify-between border-b border-line/80 px-4 py-3">
            <div>
              <p className="text-[13px] font-semibold text-ink">答题卡</p>
              <p className="mt-0.5 text-[11px] text-muted tabular-nums">
                共 {questions.length} 题 · 已答 {answered} 题
              </p>
            </div>
            <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent tabular-nums">
              {Math.round((answered / Math.max(1, questions.length)) * 100)}%
            </span>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
            <AnswerSheetGrid
              items={sheetItems}
              currentIndex={safeIndex}
              onJump={handleJump}
              columnsClass="grid-cols-5"
            />
            <div className="mt-3.5 border-t border-line/70 pt-3">
              <AnswerSheetLegend />
            </div>
          </div>

          <div className="shrink-0 border-t border-line bg-paper/80 px-4 py-3">
            <p className="mb-2 text-[11.5px] font-semibold text-ink-2">键盘快捷键</p>
            <dl className="space-y-1.5 text-[11px] text-muted">
              <div className="flex items-center justify-between gap-2">
                <dt>选答选项</dt>
                <dd className="flex items-center gap-1 font-mono text-[10.5px] text-ink">
                  <kbd className="rounded border border-line bg-card px-1.5 py-[1px]">A-D</kbd>
                  <span className="text-faint">/</span>
                  <kbd className="rounded border border-line bg-card px-1.5 py-[1px]">1-4</kbd>
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt>确认提交 / 下一题</dt>
                <dd className="flex items-center gap-1 font-mono text-[10.5px] text-ink">
                  <kbd className="rounded border border-line bg-card px-1.5 py-[1px]">Enter</kbd>
                  <span className="text-faint">/</span>
                  <kbd className="rounded border border-line bg-card px-1.5 py-[1px]">Space</kbd>
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt>上一题 / 下一题</dt>
                <dd className="flex items-center gap-1 font-mono text-[10.5px] text-ink">
                  <kbd className="rounded border border-line bg-card px-1.5 py-[1px]">←</kbd>
                  <kbd className="rounded border border-line bg-card px-1.5 py-[1px]">→</kbd>
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt>标记不确定</dt>
                <dd className="font-mono text-[10.5px] text-ink">
                  <kbd className="rounded border border-line bg-card px-1.5 py-[1px]">S</kbd>
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt>开 / 关法典抽屉</dt>
                <dd className="font-mono text-[10.5px] text-ink">
                  <kbd className="rounded border border-line bg-card px-1.5 py-[1px]">C</kbd>
                </dd>
              </div>
            </dl>
          </div>
        </aside>
      </div>

      <AnswerSheet
        open={sheetOpen}
        items={sheetItems}
        currentIndex={safeIndex}
        answered={answered}
        onJump={handleJump}
        onClose={() => setSheetOpen(false)}
      />

      <StatuteDrawer
        open={statuteOpen}
        onClose={() => setStatuteOpen(false)}
        initialLaw={statuteLookup.law}
        initialQuery={statuteLookup.query}
      />

      {/* 交卷二次确认 */}
      <Sheet
        open={submitConfirmOpen}
        onClose={() => setSubmitConfirmOpen(false)}
        title="确认交卷？"
        footer={
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setSubmitConfirmOpen(false)}
              className={`${btn.outline} flex-1`}
            >
              继续作答
            </button>
            <button
              type="button"
              disabled={busy || stamping}
              onClick={() => void runFinishWithStamp()}
              className={`${btn.primary} flex-1`}
            >
              确认交卷
            </button>
          </div>
        }
      >
        <p className="text-sm leading-relaxed text-ink-2">
          本组共 <span className="font-semibold text-ink tabular-nums">{questions.length}</span>{' '}
          题，已作答 <span className="font-semibold text-ink tabular-nums">{answered}</span> 题
          {unansweredCount > 0 ? (
            <>
              ，还有{' '}
              <span className="font-semibold text-warn tabular-nums">{unansweredCount}</span>{' '}
              题未作答
            </>
          ) : (
            '，已全部完成'
          )}
          。确认后将加盖交卷印章并生成本组统计报告。
        </p>
      </Sheet>

      <Sheet
        open={exitOpen}
        onClose={() => setExitOpen(false)}
        title="本题还没提交"
        footer={
          <div className="flex gap-2">
            <button type="button" onClick={discardAndExit} className={`${btn.outline} flex-1`}>
              放弃并退出
            </button>
            <button
              type="button"
              onClick={() => {
                setExitOpen(false);
                void runFinishWithStamp();
              }}
              className={`${btn.primary} flex-1`}
            >
              直接交卷
            </button>
          </div>
        }
      >
        <p className="text-sm leading-relaxed text-ink-2">
          已选的答案还没提交，退出后不会保存。也可以直接交卷，把这组题结算掉。
        </p>
      </Sheet>

      <SubmitStampOverlay visible={stamping} onSkip={handleSkipStamp} />
    </div>
  );
}
