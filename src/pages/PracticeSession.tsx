import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { Badge } from '@/components/Badge';
import { Icon } from '@/components/Icon';
import { btn } from '@/components/ui';
import { AnswerSheet } from '@/components/question/AnswerSheet';
import { QuestionTimer } from '@/components/question/QuestionTimer';
import { Sheet } from '@/components/kit';
import { db } from '@/db/db';
import { setDisputed } from '@/db/repos/questions';
import { isAiSimulated } from '@/domain/questionOrigin';
import { grade } from '@/domain/scoring';
import type { Attempt, Question, Session, Source } from '@/schemas';
import { QUESTION_TYPE_LABELS } from '@shared/constants';
import { finishSession, getSessionDetail, recordAnswer } from '@/useCases/practice';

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
  onToggleQuickSubmit,
  onSelectionDirtyChange,
  onPrev,
  onNext,
  onSubmitted,
  onError,
}: {
  question: Question;
  session: Session;
  attempt: Attempt | undefined;
  index: number;
  total: number;
  hasPrev: boolean;
  quickSubmit: boolean;
  onToggleQuickSubmit: () => void;
  /** 把"这一题有选了但没提交的答案"上报给外层，退出确认靠它判断 */
  onSelectionDirtyChange: (dirty: boolean) => void;
  onPrev: () => void;
  onNext: () => void;
  onSubmitted: () => void;
  onError: (message: string) => void;
}) {
  const [selected, setSelected] = useState<string[]>(attempt?.selectedKeys ?? []);
  const [busy, setBusy] = useState(false);
  const [flagBusy, setFlagBusy] = useState(false);
  const [flagged, setFlagged] = useState(
    () => localStorage.getItem(`${FLAGGED_KEY_PREFIX}${question.id}`) === '1',
  );
  const [startedAt] = useState(() => Date.now());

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
  const feedback =
    session.config.instantFeedback && attempt
      ? grade(question, attempt.selectedKeys, session.scoringPolicy)
      : null;

  const isLast = index === total - 1;

  // 判分理由常常和结论同词（"回答正确"），重复一遍只会让面板变吵。
  const verdictText =
    feedback?.verdict === 'correct'
      ? '回答正确'
      : feedback?.verdict === 'partial'
        ? '部分正确'
        : feedback?.verdict === 'invalid'
          ? '题目数据异常'
          : '回答错误';

  const selectedDirty = !attempt && selected.length > 0;

  // 退出确认只看"当前题有没有选了没提交的答案"，由外层持有这个状态
  useEffect(() => {
    onSelectionDirtyChange(selectedDirty);
  }, [selectedDirty, onSelectionDirtyChange]);

  function choose(key: string) {
    if (busy || attempt || feedback) return;
    if (question.type === 'multi' || question.type === 'indefinite') {
      setSelected((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
      return;
    }
    setSelected([key]);
    // 快刷只对单选题生效：多选/不定项永远手动提交，否则手指一滑就交了一个漏选的答案
    if (question.type === 'single' && quickSubmit) void submit([key]);
  }

  function toggleFlag() {
    const next = !flagged;
    const key = `${FLAGGED_KEY_PREFIX}${question.id}`;
    if (next) localStorage.setItem(key, '1');
    else localStorage.removeItem(key);
    setFlagged(next);
  }

  async function toggleDisputed() {
    setFlagBusy(true);
    try {
      await setDisputed(question.id, !question.disputed, question.disputedNote);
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

  return (
    <div>
      <div className="mb-2.5 flex flex-wrap items-center gap-1.5">
        <Badge tone="accent">{QUESTION_TYPE_LABELS[question.type]}</Badge>
        {question.type === 'multi' || question.type === 'indefinite' ? (
          <Badge tone="warn">少选 / 多选 / 错选均不得分</Badge>
        ) : null}
        {question.disputed ? <Badge tone="bad">有争议</Badge> : null}
        {simulated ? (
          <Badge tone="warn" title="AI 生成的模拟题，非真题；答案需人工核对">
            模拟题
          </Badge>
        ) : null}
        {question.stats.attempts > 0 ? <Badge>历史作答 {question.stats.attempts} 次</Badge> : null}
        {question.type === 'single' ? (
          <button
            type="button"
            role="switch"
            aria-checked={quickSubmit}
            onClick={onToggleQuickSubmit}
            title="开启后点选选项即提交本题"
            className={`ml-auto inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors ${
              quickSubmit
                ? 'border-accent/40 bg-accent-soft text-accent'
                : 'border-line text-muted hover:text-ink'
            }`}
          >
            <span
              className={`inline-block h-2 w-2 rounded-full ${quickSubmit ? 'bg-accent' : 'bg-surface-3'}`}
            />
            快刷
          </button>
        ) : null}
      </div>

      <div className="flex items-start justify-between gap-3">
        <h1 className="min-w-0 flex-1 text-lg leading-relaxed font-medium whitespace-pre-wrap text-ink">
          {question.stem}
        </h1>
        <div className="flex shrink-0 items-center gap-1 pt-0.5">
          <button
            type="button"
            aria-pressed={flagged}
            onClick={toggleFlag}
            title="只在本机标记，不写入题库"
            className={`inline-flex h-10 items-center rounded-ctl border px-2.5 text-[11px] font-medium transition-colors ${
              flagged
                ? 'border-warn/40 bg-warn/10 text-warn'
                : 'border-line text-muted hover:bg-surface-2 hover:text-ink'
            }`}
          >
            标疑
          </button>
          <button
            type="button"
            disabled={flagBusy}
            aria-pressed={question.disputed}
            onClick={() => void toggleDisputed()}
            className={`inline-flex h-10 items-center rounded-ctl border px-2.5 text-[11px] font-medium transition-colors disabled:opacity-45 ${
              question.disputed
                ? 'border-bad/40 bg-bad/10 text-bad'
                : 'border-line text-muted hover:bg-surface-2 hover:text-ink'
            }`}
          >
            {question.disputed ? '取消争议' : '标争议'}
          </button>
        </div>
      </div>

      <ul className="mt-4 space-y-2">
        {question.options.map((o) => {
          const isSelected = selected.includes(o.key);
          const isCorrect = feedback?.correctKeys.includes(o.key) ?? false;
          const isWrongPick = feedback !== null && isSelected && !isCorrect;
          return (
            <li key={o.key}>
              <button
                type="button"
                disabled={busy || Boolean(attempt) || feedback !== null}
                onClick={() => choose(o.key)}
                className={`lm-press flex w-full items-start gap-3 rounded-ctl border px-3.5 py-3 text-left text-sm transition-colors ${
                  isCorrect
                    ? 'border-good/50 bg-good/10'
                    : isWrongPick
                      ? 'lm-shake border-bad/50 bg-bad/10'
                      : isSelected
                        ? 'border-accent bg-accent-soft'
                        : 'border-line hover:border-line-strong hover:bg-surface-2/60'
                } disabled:cursor-default`}
              >
                <span
                  className={`mt-px flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-medium ${
                    isCorrect
                      ? 'border-good/50 bg-good/15 text-good'
                      : isWrongPick
                        ? 'border-bad/50 bg-bad/15 text-bad'
                        : isSelected
                          ? 'border-accent bg-accent text-on-accent'
                          : 'border-line text-muted'
                  }`}
                >
                  {o.key}
                </span>
                <span className="flex-1 leading-relaxed whitespace-pre-wrap">{o.text}</span>
                {isCorrect ? (
                  <Icon name="check" className="mt-1 h-4 w-4 shrink-0 text-good" />
                ) : null}
                {isWrongPick ? (
                  <Icon name="cross" className="mt-1 h-4 w-4 shrink-0 text-bad" />
                ) : null}
              </button>
              {feedback && o.explain ? (
                <p className="mt-1.5 ml-10 text-xs leading-relaxed text-muted">{o.explain}</p>
              ) : null}
            </li>
          );
        })}
      </ul>

      {feedback ? (
        <div
          className={`lm-rise mt-4 rounded-card border px-4 py-3.5 text-sm ${
            feedback.verdict === 'correct'
              ? 'border-good/40 bg-good/5'
              : feedback.verdict === 'partial'
                ? 'border-warn/40 bg-warn/5'
                : 'border-bad/40 bg-bad/5'
          }`}
        >
          <p className="flex items-center gap-2 font-medium">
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
            {feedback.reason && feedback.reason !== verdictText ? (
              <span className="text-xs font-normal text-muted">{feedback.reason}</span>
            ) : null}
          </p>
          <p className="mt-1.5 text-xs">
            <span className="text-muted">正确答案：</span>
            <span className="font-medium text-good">{feedback.correctKeys.join('、') || '—'}</span>
            {attempt && attempt.selectedKeys.length > 0 ? (
              <>
                <span className="ml-3 text-muted">你的答案：</span>
                <span className="font-medium text-ink">{attempt.selectedKeys.join('、')}</span>
              </>
            ) : null}
          </p>
          {question.analysis ? (
            <p className="mt-2 leading-relaxed whitespace-pre-wrap text-ink-2">
              {question.analysis}
            </p>
          ) : null}
        </div>
      ) : null}

      {/* 贴底固定：选项少时也不会浮在屏幕中间；安全区留白由 env() 让给手势条 */}
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-surface/95 backdrop-blur">
        <div className="mx-auto flex max-w-2xl flex-wrap items-center gap-2 px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]">
        {feedback ? (
          <button
            type="button"
            onClick={onNext}
            className={`${btn.primary} flex-1 py-2.5 sm:flex-none`}
          >
            {isLast ? '完成并交卷' : '下一题'}
            {isLast ? null : <Icon name="arrowRight" className="h-4 w-4" />}
          </button>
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
  const [exitOpen, setExitOpen] = useState(false);
  const [pendingSelection, setPendingSelection] = useState(false);
  const [quickSubmit, setQuickSubmit] = useState(() => localStorage.getItem(QUICK_SUBMIT_KEY) === '1');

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

  return (
    <div className="mx-auto max-w-2xl px-4 pt-4 pb-[calc(env(safe-area-inset-bottom)+7rem)]">
      <header className="mb-4">
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={handleExit}
            className={`${btn.quiet} h-10 justify-self-start whitespace-nowrap`}
          >
            <Icon name="chevronLeft" className="h-4 w-4" />
            退出
          </button>
          <QuestionTimer key={question.id} />
          <div className="flex items-center gap-2 justify-self-end">
            <button
              type="button"
              onClick={() => setSheetOpen(true)}
              className={`${btn.outline} h-10 whitespace-nowrap`}
            >
              答题卡
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleFinish()}
              className={`${btn.quiet} h-10 whitespace-nowrap`}
            >
              交卷
            </button>
          </div>
        </div>
        <div className="mt-2.5 flex items-center justify-between gap-2">
          <span className="text-sm text-ink-2 tabular-nums">
            第 {index + 1} / {questions.length} 题
          </span>
          <span className="text-xs text-muted tabular-nums">已答 {answered}</span>
        </div>
        <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-surface-3">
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
        onToggleQuickSubmit={toggleQuickSubmit}
        onSelectionDirtyChange={setPendingSelection}
        onPrev={() => setIndex((i) => Math.max(0, i - 1))}
        onNext={goNext}
        onSubmitted={() => setError(null)}
        onError={setError}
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
