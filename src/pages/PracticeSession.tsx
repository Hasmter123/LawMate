import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { Badge } from '@/components/Badge';
import { Icon } from '@/components/Icon';
import { btn } from '@/components/ui';
import { AnalysisTabs } from '@/components/question/AnalysisTabs';
import { AnswerSheet } from '@/components/question/AnswerSheet';
import { DisputeButton } from '@/components/question/DisputeButton';
import { LinkedLegalText } from '@/components/question/LinkedLegalText';
import { QuestionTimer } from '@/components/question/QuestionTimer';
import { RubricBreakdown } from '@/components/question/RubricBreakdown';
import { RubricPanel } from '@/components/question/RubricPanel';
import { StatuteDrawer } from '@/components/question/StatuteDrawer';
import { Sheet } from '@/components/kit';
import { db } from '@/db/db';
import { setDisputed } from '@/db/repos/questions';
import { buildAtomicCardPrompt } from '@/domain/atomicCard';
import { splitCaseMaterial } from '@/domain/caseMaterial';
import { resolveDisputeMeta } from '@/domain/dispute';
import { buildDisplayOptions, mapOriginalKeysToDisplay } from '@/domain/optionShuffle';
import { isAiSimulated } from '@/domain/questionOrigin';
import { isRubricScored } from '@/domain/questionKind';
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
import type { Attempt, DisputeType, Question, RubricVerdict, Session, Source } from '@/schemas';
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
const FLAGGED_KEY_PREFIX = 'lawmate.flagged.';

/**
 * 单题面板。
 * 用 `key={question.id}` 强制重挂载来重置内部状态——比在 effect 里手动同步
 * selected/feedback 更不容易出错（也不会有依赖数组漏项的隐患）。
 */
function QuestionPanel({
  question,
  session,
  attempt,
  index,
  total,
  hasPrev,
  quickSubmit,
  readingScale,
  highlightActors,
  onToggleQuickSubmit,
  onToggleHighlightActors,
  onSelectionDirtyChange,
  onPrev,
  onNext,
  onOpenStatute,
  onSubmitted,
  onError,
  hotkeysDisabled,
}: {
  question: Question;
  session: Session;
  attempt: Attempt | undefined;
  index: number;
  total: number;
  hasPrev: boolean;
  quickSubmit: boolean;
  readingScale: ReadingScale;
  highlightActors: boolean;
  onToggleQuickSubmit: () => void;
  onToggleHighlightActors: () => void;
  /** 把"这一题有选了但没提交的答案"上报给外层，退出确认靠它判断 */
  onSelectionDirtyChange: (dirty: boolean) => void;
  onPrev: () => void;
  onNext: () => void;
  onOpenStatute: (target?: StatuteRefTarget) => void;
  onSubmitted: () => void;
  onError: (message: string) => void;
  hotkeysDisabled: boolean;
}) {
  // 主观案例题与法条背诵共用同一条自评链路（草稿 → 逐点自评 → 提交）
  const isSubjective = isRubricScored(question.type);
  const caseSplit = splitCaseMaterial(question.stem, question.type);
  const structuredStem = useMemo(() => structureLegalStem(question.stem), [question.stem]);
  const [materialCollapsed, setMaterialCollapsed] = useState(false);
  const [selected, setSelected] = useState<string[]>(attempt?.selectedKeys ?? []);
  /** 排除法划线选项（存 originalKey）：刷法考多选题的核心减负工具 */
  const [eliminated, setEliminated] = useState<string[]>([]);
  /** 不确定（蒙题）标记：勾选后即使答对也会进错题重刷池并生成 SM-2 记忆卡 */
  const [uncertain, setUncertain] = useState<boolean>(() => attempt?.confidence === 1);
  const [uncertainBusy, setUncertainBusy] = useState(false);
  const [draftAnswer, setDraftAnswer] = useState('');
  const [evaluating, setEvaluating] = useState(false);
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

  const shuffleActive = Boolean(session.config.shuffleOptions) && !isSubjective && question.type !== 'tf';
  const displayOptions = useMemo(
    () => buildDisplayOptions(question, shuffleActive, `${session.id}:${question.id}`),
    [question, shuffleActive, session.id],
  );
  const isWrongbookMode = session.mode === 'wrongbook';
  const useScrollableStem = !isSubjective && (isWrongbookMode || question.stem.length > 100);

  // 这道题是不是 AI 模拟题：从它的来源推导（PRD 阶段 3 要求练习页显式标注）。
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

  // 反馈完全由数据库里的记录推导：不额外存一份"刚才判了什么"，避免两处真相。
  // 主观题绝不调用 grade()（其显式拒绝 subjective 且无选项）；改由 scoreRubric 计算。
  const feedback =
    !isSubjective && session.config.instantFeedback && attempt
      ? grade(question, attempt.selectedKeys, session.scoringPolicy)
      : null;

  const rubricFeedback =
    isSubjective && session.config.instantFeedback && attempt && question.rubric
      ? scoreRubric(question.rubric, attempt.rubricVerdicts)
      : null;

  const isLast = index === total - 1;

  // 判分理由常常和结论同词（"回答正确"），重复一遍只会让面板变吵。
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

  const selectedDirty = !attempt && (
    isSubjective
      ? draftAnswer.trim().length > 0 || evaluating
      : selected.length > 0
  );

  // 退出确认只看"当前题有没有选了没提交的答案"，由外层持有这个状态
  useEffect(() => {
    onSelectionDirtyChange(selectedDirty);
  }, [selectedDirty, onSelectionDirtyChange]);

  function choose(key: string) {
    if (busy || attempt || feedback || isSubjective) return;
    setEliminated((prev) => prev.filter((k) => k !== key));
    if (question.type === 'multi' || question.type === 'indefinite') {
      setSelected((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
      return;
    }
    setSelected([key]);
    // 快刷只对单选题生效：多选/不定项永远手动提交，否则手指一滑就交了一个漏选的答案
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

  // 桌面端全键盘疾速刷题流：A-F / 1-6 选选项，Enter/Space 提交或下一题，←/→ 切题，S 查法条，X 标疑
  useEffect(() => {
    if (hotkeysDisabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const upper = e.key.toUpperCase();
      if (upper === 'S') {
        e.preventDefault();
        onOpenStatute();
        return;
      }
      if (upper === 'X') {
        e.preventDefault();
        toggleFlag();
        return;
      }
      if (e.key === 'ArrowLeft' && hasPrev) {
        e.preventDefault();
        onPrev();
        return;
      }
      if (e.key === 'ArrowRight' && !isLast) {
        e.preventDefault();
        onNext();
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
      await recordAnswer({
        sessionId: session.id,
        questionId: question.id,
        selectedKeys: keys,
        uncertain,
        elapsedMs: Date.now() - startedAt,
      });
      onSubmitted();
      // 练习模式留在本题看解析；考试模式直接进入下一题
      if (!session.config.instantFeedback) onNext();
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
    // 已提交后也可以追记「不确定（蒙题）」，将蒙对的题立刻补入错题重刷池与 SM-2 记忆卡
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
      // 判分语义硬约束：
      // 1. 用户点「跳过 / 未作答」=> 传空数组 []，scoreRubric 返回 unanswered，不进错题集；
      // 2. 用户提交作答后进入自评、若一个点都没命中 => 使用 emptyVerdicts(rubric)，返回 wrong 并写入错题集；
      // 3. 两者不得混用，也不得用 emptyVerdicts 代表 "跳过"。
      await recordAnswer({
        sessionId: session.id,
        questionId: question.id,
        rubricVerdicts: verdicts,
        uncertain,
        elapsedMs: Date.now() - startedAt,
      });
      onSubmitted();
      if (!session.config.instantFeedback) onNext();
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

  return (
    <div>
      {/* 顶行元数据 + 阅读/减负微工具条 */}
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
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

        <div className="ml-auto flex items-center gap-1.5">
          <button
            type="button"
            role="switch"
            aria-checked={highlightActors}
            onClick={onToggleHighlightActors}
            title="为案情中的甲、乙、丙、丁添加不同颜色的轻量胶囊底纹"
            className={`lm-press inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors ${
              highlightActors
                ? 'border-accent/40 bg-accent-soft text-accent'
                : 'border-line text-muted hover:text-ink'
            }`}
          >
            人物标色
          </button>
          <button
            type="button"
            aria-pressed={uncertain}
            disabled={uncertainBusy}
            onClick={() => void handleToggleUncertain()}
            title="勾选后即使本题答对，也会加入错题重刷池并生成 SM-2 记忆卡"
            className={`lm-press inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors ${
              uncertain
                ? 'border-warn/50 bg-warn-soft text-warn'
                : 'border-line text-muted hover:text-ink'
            }`}
          >
            {uncertain ? '已标不确定' : '不确定'}
          </button>
          {question.type === 'single' ? (
            <button
              type="button"
              role="switch"
              aria-checked={quickSubmit}
              onClick={onToggleQuickSubmit}
              title="开启后点选选项即提交本题"
              className={`lm-press inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                quickSubmit
                  ? 'border-accent/40 bg-accent-soft text-accent'
                  : 'border-line text-muted hover:text-ink'
              }`}
            >
              <span
                className={`inline-block h-1.5 w-1.5 rounded-full ${quickSubmit ? 'bg-accent' : 'bg-surface-3'}`}
              />
              快刷
            </button>
          ) : null}
        </div>
      </div>

      {useSubjectiveMaterialBox ? (
        <div className="space-y-3">
          {/* 主观题案情材料独立折叠对照区 */}
          <section
            aria-label="案情材料"
            className="border-b border-line pb-3"
          >
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs">
                <span className="font-medium text-ink-2">案情材料</span>
                <span className="tabular-nums text-muted">{caseSplit.material.length} 字</span>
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
              <div
                className="max-h-52 space-y-3 overflow-y-auto overscroll-contain pr-1 text-ink sm:max-h-64"
                style={stemTextStyle}
              >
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

          <div className="flex items-start justify-between gap-2.5">
            {caseSplit.prompt ? (
              <h1
                className="min-w-0 flex-1 rounded-lg border-l-[3px] border-accent/65 bg-accent-soft/55 px-3 py-2 font-sans font-semibold whitespace-pre-wrap text-ink"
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
            <div className="flex shrink-0 items-center gap-1 pt-0.5">
              <button
                type="button"
                aria-pressed={flagged}
                onClick={toggleFlag}
                title="只在本机标记，不写入题库"
                className={`inline-flex h-8 items-center rounded-ctl border px-2 text-[11px] font-medium transition-colors ${
                  flagged
                    ? 'border-warn/40 bg-warn/10 text-warn'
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
        </div>
      ) : (
        /* 客观题通栏清爽排版：去外层冗余边框与阴影，支持长案情独立滚动 + 自动分段 + 末尾设问高亮剥离 */
        <div className={useScrollableStem ? 'border-b border-line/65 pb-3' : 'pb-1'}>
          <div
            className={
              useScrollableStem
                ? 'max-h-[40dvh] space-y-3 overflow-y-auto overscroll-contain pr-0.5'
                : 'space-y-3'
            }
            style={stemTextStyle}
          >
            {structuredStem.narrativeParagraphs.length > 0 ? (
              <div className="space-y-3 text-ink">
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
              <h1 className="rounded-lg border-l-[3px] border-accent/65 bg-accent-soft/55 px-3 py-2 font-sans font-semibold whitespace-pre-wrap text-ink">
                <LinkedLegalText
                  text={structuredStem.prompt}
                  onOpenStatute={onOpenStatute}
                  highlightActors={highlightActors}
                />
              </h1>
            ) : null}
          </div>

          <div className="mt-2.5 flex items-center justify-end gap-1.5">
            {question.stats.attempts > 0 ? (
              <span className="mr-auto text-[11px] text-faint tabular-nums">
                历史作答 {question.stats.attempts} 次
              </span>
            ) : null}
            <button
              type="button"
              aria-pressed={flagged}
              onClick={toggleFlag}
              title="只在本机标记，不写入题库"
              className={`inline-flex h-7 items-center rounded-ctl border px-2 text-[11px] font-medium transition-colors ${
                flagged
                  ? 'border-warn/40 bg-warn/10 text-warn'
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

      {/* 客观题分支：10px 选项间距 + 12px 14px 内边距 + Flex 顶部对齐 + 最右侧内置低对比度 × 排除 */}
      {!isSubjective ? (
        <>
          <ul className="mt-4 space-y-[10px]">
            {displayOptions.map((o) => {
              const isSelected = selected.includes(o.originalKey);
              const isEliminated = !feedback && !attempt && eliminated.includes(o.originalKey);
              const isCorrect = feedback?.correctKeys.includes(o.originalKey) ?? false;
              const isWrongPick = feedback !== null && isSelected && !isCorrect;
              const canEliminate = !busy && !attempt && feedback === null && question.type !== 'tf';
              return (
                <li
                  key={o.originalKey}
                  className={`flex items-stretch rounded-ctl border transition-all ${
                    isCorrect
                      ? 'border-good/50 bg-good/10'
                      : isWrongPick
                        ? 'lm-shake border-bad/50 bg-bad/10'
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
                    className="lm-press flex min-w-0 flex-1 items-start gap-3 px-[14px] py-[12px] text-left disabled:cursor-default"
                    style={optionTextStyle}
                  >
                    <span
                      className={`mt-[2px] flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-medium ${
                        isCorrect
                          ? 'border-good/50 bg-good/15 text-good'
                          : isWrongPick
                            ? 'border-bad/50 bg-bad/15 text-bad'
                            : isSelected
                              ? 'border-accent bg-accent text-on-accent'
                              : 'border-line text-muted'
                      }`}
                    >
                      {o.displayKey}
                    </span>
                    <span
                      className={`min-w-0 flex-1 whitespace-pre-wrap text-ink ${
                        isEliminated ? 'line-through text-muted' : ''
                      }`}
                    >
                      <LinkedLegalText
                        text={o.text}
                        highlightActors={highlightActors}
                      />
                    </span>
                    {isCorrect ? (
                      <Icon name="check" className="mt-1 h-4 w-4 shrink-0 text-good" />
                    ) : null}
                    {isWrongPick ? (
                      <Icon name="cross" className="mt-1 h-4 w-4 shrink-0 text-bad" />
                    ) : null}
                  </button>
                  {canEliminate ? (
                    <button
                      type="button"
                      aria-pressed={isEliminated}
                      aria-label={isEliminated ? `取消排除选项 ${o.displayKey}` : `排除选项 ${o.displayKey}`}
                      title={isEliminated ? '取消排除' : '划掉排除此项'}
                      onClick={() => toggleEliminate(o.originalKey)}
                      className="flex w-9 shrink-0 items-center justify-center border-l border-line/50 text-[13px] text-faint/75 transition-colors hover:text-muted"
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
              className={`lm-rise mt-4 rounded-card border px-4 py-3.5 ${
                feedback.verdict === 'correct'
                  ? 'border-good/40 bg-good/5'
                  : feedback.verdict === 'partial'
                    ? 'border-warn/40 bg-warn/5'
                    : 'border-bad/40 bg-bad/5'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex items-center gap-2 text-sm font-medium">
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
                    {mapOriginalKeysToDisplay(feedback.correctKeys, displayOptions).join('、') || '—'}
                  </span>
                  {attempt && attempt.selectedKeys.length > 0 ? (
                    <>
                      <span className="ml-2.5 text-muted">你选 </span>
                      <span className="font-semibold text-ink">
                        {mapOriginalKeysToDisplay(attempt.selectedKeys, displayOptions).join('、')}
                      </span>
                    </>
                  ) : null}
                </p>
              </div>

              {uncertain && feedback.verdict === 'correct' ? (
                <p className="mt-2 rounded-ctl border border-warn/30 bg-warn-soft px-2.5 py-1.5 text-xs text-warn">
                  已标记「不确定（蒙题）」：本题虽答对，仍已加入错题重刷池并生成 SM-2 记忆卡。
                </p>
              ) : null}

              {/* 解析区三标签折叠面板：默认仅展开「核心考点」 */}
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
                        placeholder='粘贴 AI 返回的原子化记忆卡 JSON（含 frontTitle / backRule / pitfallNote）…'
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
        /* 主观题分支：未提交时（草稿作答区/自评面板）与已提交时的三段论得分反馈 */
        <div className="mt-4 space-y-4">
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
                  rows={8}
                  value={draftAnswer}
                  onChange={(e) => setDraftAnswer(e.target.value)}
                  placeholder="在此写下你的作答：案例题写结论、依据与说理；法条背诵题默写条文（作答文本仅供本人比对自评，不作系统存档）..."
                  className="w-full rounded-ctl border border-line bg-surface p-3 text-sm leading-relaxed text-ink placeholder:text-muted focus:border-accent focus:outline-none"
                />
              </div>
            ) : (
              <div className="space-y-3">
                {draftAnswer.trim() ? (
                  <details className="rounded-ctl border border-line bg-surface-2 p-3 text-xs">
                    <summary className="cursor-pointer font-medium text-ink-2 select-none">
                      查看我的作答草稿（{draftAnswer.length} 字）
                    </summary>
                    <p className="mt-2 whitespace-pre-wrap leading-relaxed text-ink">
                      {draftAnswer}
                    </p>
                  </details>
                ) : null}

                {question.rubric ? (
                  <RubricPanel
                    rubric={question.rubric}
                    verdicts={subjectiveVerdicts}
                    onChange={setSubjectiveVerdicts}
                  />
                ) : (
                  <p className="text-xs text-bad">此题缺少采分点配置</p>
                )}
              </div>
            )
          ) : null}

          {rubricFeedback ? (
            <div className="space-y-4">
              <div
                className={`lm-rise rounded-card border px-4 py-3.5 text-sm ${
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
                    <span className="text-xs font-normal tabular-nums text-muted ml-auto">
                      实得分：{rubricFeedback.rawScore} / {question.rubric.maxScore} 分（得分率 {Math.round(rubricFeedback.scoreAwarded * 100)}%）
                    </span>
                  ) : null}
                </p>
                {question.analysis ? (
                  <div className="mt-2.5 border-t border-line/60 pt-2 text-xs leading-relaxed whitespace-pre-wrap text-ink-2">
                    <span className="font-medium text-ink block mb-0.5">参考解析：</span>
                    <LinkedLegalText text={question.analysis} onOpenStatute={onOpenStatute} />
                  </div>
                ) : null}
              </div>

              {question.rubric &&
              rubricFeedback.verdict !== 'unanswered' &&
              rubricFeedback.verdict !== 'invalid' ? (
                <div className="flex flex-wrap items-center gap-2.5">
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
                      仅针对未满分段落生成 SM-2 记忆卡，全对时生成要点总卡
                    </span>
                  )}
                </div>
              ) : null}

              {question.rubric ? (
                <RubricBreakdown rubric={question.rubric} verdicts={attempt?.rubricVerdicts ?? []} />
              ) : null}
            </div>
          ) : null}
        </div>
      )}

      {/* 贴底固定：选项少时也不会浮在屏幕中间；安全区留白由 env() 让给手势条 */}
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface/95 backdrop-blur">
        <div className="mx-auto flex max-w-2xl flex-wrap items-center gap-2 px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]">
        {feedback || rubricFeedback ? (
          <button
            type="button"
            onClick={onNext}
            className={`${btn.primary} flex-1 py-2.5 sm:flex-none`}
          >
            {isLast ? '完成并交卷' : '下一题'}
            {isLast ? null : <Icon name="arrowRight" className="h-4 w-4" />}
          </button>
        ) : isSubjective ? (
          !evaluating ? (
            <>
              <button
                type="button"
                disabled={busy || Boolean(attempt)}
                onClick={() => setEvaluating(true)}
                className={`${btn.primary} flex-1 py-2.5 sm:flex-none`}
              >
                进入逐点自评
              </button>
              <button
                type="button"
                disabled={busy || Boolean(attempt)}
                onClick={() => void submitSubjective([])}
                className={`${btn.outline} whitespace-nowrap py-2.5`}
              >
                跳过
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={busy || Boolean(attempt)}
                onClick={() => void submitSubjective(subjectiveVerdicts)}
                className={`${btn.primary} flex-1 py-2.5 sm:flex-none`}
              >
                {busy ? '提交中…' : '提交自评结果'}
              </button>
              <button
                type="button"
                disabled={busy || Boolean(attempt)}
                onClick={() => setEvaluating(false)}
                className={`${btn.outline} py-2.5`}
              >
                返回修改作答
              </button>
              <button
                type="button"
                disabled={busy || Boolean(attempt)}
                onClick={() => void submitSubjective([])}
                className={`${btn.quiet} py-2.5`}
              >
                跳过
              </button>
            </>
          )
        ) : (
          <>
            <button
              type="button"
              disabled={busy || Boolean(attempt) || selected.length === 0}
              onClick={() => void submit(selected)}
              className={`${btn.primary} flex-1 py-2.5 sm:flex-none`}
            >
              {attempt ? '已作答' : busy ? '提交中…' : '提交本题'}
            </button>
            <button
              type="button"
              disabled={busy || Boolean(attempt)}
              onClick={() => void submit([])}
              className={`${btn.outline} py-2.5`}
            >
              跳过
            </button>
          </>
        )}

        <button
            type="button"
            disabled={!hasPrev}
            onClick={onPrev}
            className={`${btn.quiet} ml-auto`}
          >
            <Icon name="arrowLeft" className="h-4 w-4" />
            上一题
          </button>
        </div>
      </div>
    </div>
  );
}

export default function PracticeSession() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [statuteOpen, setStatuteOpen] = useState(false);
  const [statuteLookup, setStatuteLookup] = useState<{ law?: string; query?: string }>({});
  const [exitOpen, setExitOpen] = useState(false);
  const [aaOpen, setAaOpen] = useState(false);
  const [readingDensity, setReadingDensity] = useState<ReadingDensity>(() => loadReadingDensity());
  const [highlightActors, setHighlightActors] = useState<boolean>(() => loadHighlightActors());
  const [pendingSelection, setPendingSelection] = useState(false);
  const [quickSubmit, setQuickSubmit] = useState(() => localStorage.getItem(QUICK_SUBMIT_KEY) === '1');
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);

  const readingScale = READING_SCALES[readingDensity];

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
        ? // 会话不存在时 getSessionDetail 会抛错；这里收成 null，
          // 让下面的"会话不存在"分支渲染人话，而不是把整页交给路由错误边界
          getSessionDetail(sessionId).catch(() => null)
        : Promise.resolve(null),
    [sessionId],
  );

  if (!sessionId) return null;
  if (detail === undefined) return <p className="p-6 text-sm text-muted">加载中…</p>;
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

  // 显式收窄成 string：函数声明会被提升，TS 不会把外层的 if 收窄带进闭包。
  const activeSessionId: string = sessionId;
  const { session, questions, attempts } = detail;
  const question = questions[Math.min(index, questions.length - 1)];
  const attempt = attempts.find((a) => a.questionId === question?.id);
  const answered = attempts.length;
  const sheetItems = questions.map((q, i) => ({
    index: i,
    verdict: attempts.find((a) => a.questionId === q.id)?.verdict ?? null,
  }));

  async function handleFinish() {
    setBusy(true);
    try {
      await finishSession(activeSessionId);
      navigate(`/practice/result/${activeSessionId}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  function goNext() {
    if (index >= questions.length - 1) {
      void handleFinish();
      return;
    }
    setIndex((i) => i + 1);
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

  function handleTouchStart(e: React.TouchEvent) {
    const target = e.target as HTMLElement | null;
    if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
    const t = e.touches[0];
    if (!t) return;
    swipeStartRef.current = { x: t.clientX, y: t.clientY };
  }

  function handleTouchEnd(e: React.TouchEvent) {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start || sheetOpen || statuteOpen || exitOpen) return;
    const t = e.changedTouches[0];
    if (!t) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) < 64 || Math.abs(dx) < Math.abs(dy) * 1.6) return;
    if (dx < 0 && index < questions.length - 1) {
      setIndex((i) => i + 1);
    } else if (dx > 0 && index > 0) {
      setIndex((i) => i - 1);
    }
  }

  return (
    <div
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      className="mx-auto max-w-2xl px-[18px] pt-3.5 pb-[calc(env(safe-area-inset-bottom)+7rem)]"
    >
      <header className="relative mb-3.5">
        <div className="flex items-center justify-between gap-1">
          <button
            type="button"
            disabled={busy}
            onClick={handleExit}
            className={`${btn.quiet} h-9 px-1.5 whitespace-nowrap`}
          >
            <Icon name="chevronLeft" className="h-4 w-4" />
            退出
          </button>
          <div className="flex items-center gap-1.5 text-xs text-ink-2 tabular-nums">
            <span className="font-semibold">
              {index + 1}/{questions.length}
            </span>
            <QuestionTimer key={question.id} />
          </div>
          <div className="flex items-center gap-1 sm:gap-1.5">
            <button
              type="button"
              aria-expanded={aaOpen}
              aria-label="阅读排版偏好"
              onClick={() => setAaOpen((v) => !v)}
              className={`lm-press inline-flex h-9 items-center justify-center rounded-ctl border px-2 text-xs font-semibold tracking-tight transition-colors ${
                aaOpen
                  ? 'border-accent bg-accent-soft text-accent'
                  : 'border-line bg-card text-ink-2 hover:bg-surface-2'
              }`}
            >
              Aa
            </button>
            <button
              type="button"
              onClick={() => openStatuteDrawer()}
              className={`${btn.outline} h-9 px-2 text-xs whitespace-nowrap`}
            >
              查法条
            </button>
            <button
              type="button"
              onClick={() => {
                setAaOpen(false);
                setSheetOpen(true);
              }}
              className={`${btn.outline} h-9 px-2 text-xs whitespace-nowrap`}
            >
              答题卡
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setAaOpen(false);
                void handleFinish();
              }}
              className={`${btn.quiet} h-9 px-1.5 text-xs whitespace-nowrap`}
            >
              交卷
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
              className="lm-rise absolute top-11 right-0 z-40 w-64 rounded-card border border-line bg-card p-3.5 shadow-pop"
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
                  <p className="text-xs font-medium text-ink">人物代号标色</p>
                  <p className="text-[10.5px] text-faint">甲 / 乙 / 丙 / 丁胶囊底纹</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={highlightActors}
                  onClick={handleToggleHighlightActors}
                  className={`lm-press rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    highlightActors
                      ? 'border-accent bg-accent text-on-accent'
                      : 'border-line bg-surface text-muted'
                  }`}
                >
                  {highlightActors ? '已开启' : '已关闭'}
                </button>
              </div>
            </div>
          </>
        ) : null}

        <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-faint">
          <span className="tabular-nums">
            第 {index + 1} / {questions.length} 题 · 已答 {answered}
          </span>
          <span className="hidden sm:inline">A-D 选答 · Enter 提交/下题 · ←→ 切题 · S 查法条</span>
          <span className="sm:hidden">左右滑动切题 · 点击法条直查</span>
        </div>
        <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-surface-3">
          <div
            className="h-full rounded-full bg-accent transition-[width] duration-[220ms] ease-out"
            style={{ width: `${Math.round((answered / questions.length) * 100)}%` }}
          />
        </div>
      </header>

      <QuestionPanel
        key={question.id}
        question={question}
        session={session}
        attempt={attempt}
        index={index}
        total={questions.length}
        hasPrev={index > 0}
        quickSubmit={quickSubmit}
        readingScale={readingScale}
        highlightActors={highlightActors}
        onToggleQuickSubmit={toggleQuickSubmit}
        onToggleHighlightActors={handleToggleHighlightActors}
        onSelectionDirtyChange={setPendingSelection}
        onPrev={() => setIndex((i) => Math.max(0, i - 1))}
        onNext={goNext}
        onOpenStatute={openStatuteDrawer}
        onSubmitted={() => setError(null)}
        onError={setError}
        hotkeysDisabled={sheetOpen || statuteOpen || exitOpen || aaOpen}
      />

      {error ? <p className="mt-3 text-sm text-bad">{error}</p> : null}

      {session.config.instantFeedback ? null : (
        <p className="mt-3 text-xs text-muted">
          考试模式：作答即记录，但不显示对错。已提交的题目不可更改。
        </p>
      )}

      <AnswerSheet
        open={sheetOpen}
        items={sheetItems}
        currentIndex={index}
        answered={answered}
        onJump={setIndex}
        onClose={() => setSheetOpen(false)}
      />

      <StatuteDrawer
        open={statuteOpen}
        onClose={() => setStatuteOpen(false)}
        initialLaw={statuteLookup.law}
        initialQuery={statuteLookup.query}
      />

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
                void handleFinish();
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
    </div>
  );
}
