import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { Badge } from '@/components/Badge';
import { Icon } from '@/components/Icon';
import { PageHeader } from '@/components/PageHeader';
import { Segmented } from '@/components/kit';
import { btn } from '@/components/ui';
import { db, writeAtomically } from '@/db/db';
import { distillAtomicCardOffline } from '@/domain/atomicCard';
import { percent } from '@/lib/format';
import { RubricBreakdown } from '@/components/question/RubricBreakdown';
import { formatScore } from '@/lib/score';
import { scoreRubric } from '@/domain/rubric';
import { isRubricScored } from '@/domain/questionKind';
import { summarize } from '@/domain/scoring';
import type { Card as CardRow, Question } from '@/schemas';
import { RUBRIC_DIMENSION_ORDER, rubricDimensionLabel } from '@/schemas';
import { getSessionDetail } from '@/useCases/practice';

const VERDICT_LABEL: Record<
  string,
  { label: string; tone: 'good' | 'bad' | 'warn' | 'neutral' }
> = {
  correct: { label: '正确', tone: 'good' },
  partial: { label: '部分', tone: 'warn' },
  wrong: { label: '错误', tone: 'bad' },
  unanswered: { label: '未答', tone: 'neutral' },
  invalid: { label: '题目异常', tone: 'bad' },
};

/** 环形正确率。分段按 正确/部分/错误 的总和归一，避免"未答"把环画空。 */
function Ring({ correct, partial, wrong }: { correct: number; partial: number; wrong: number }) {
  const sum = correct + partial + wrong;
  const total = Math.max(1, sum);
  const R = 42;
  const C = 2 * Math.PI * R;

  /**
   * 进场描边：0 → 1 的进度驱动每段弧长，450ms 缓出（规范里结算页圆环的时长）。
   * 用 rAF 而不是 CSS transition：各段是累加的 dasharray 偏移，transition 会把
   * 段与段之间的接缝抖出来。
   */
  const reduceMotion =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [progress, setProgress] = useState(reduceMotion ? 1 : 0);
  const started = useRef(false);

  useEffect(() => {
    if (started.current || reduceMotion) return;
    started.current = true;
    const t0 = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - t0) / 450);
      // cubic-bezier(0.22, 1, 0.36, 1) 的近似：先快后极缓
      setProgress(1 - Math.pow(1 - t, 3));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [reduceMotion]);

  const len = (n: number) => ((n / total) * C * progress);
  const pct = sum === 0 ? 0 : Math.round((correct / total) * 100);

  const segs = [
    { n: correct, cls: 'text-good' },
    { n: partial, cls: 'text-warn' },
    { n: wrong, cls: 'text-accent' },
  ].filter((s) => s.n > 0);
  let offset = 0;

  return (
    <div className="relative h-28 w-28 shrink-0">
      <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
        <circle
          cx="50"
          cy="50"
          r={R}
          fill="none"
          stroke="currentColor"
          strokeWidth="10"
          className="text-surface-2"
        />
        {segs.map((s, i) => {
          const dash = len(s.n);
          const el = (
            <circle
              key={i}
              cx="50"
              cy="50"
              r={R}
              fill="none"
              stroke="currentColor"
              strokeWidth="10"
              strokeDasharray={`${dash} ${C - dash}`}
              strokeDashoffset={-offset}
              strokeLinecap="round"
              className={s.cls}
            />
          );
          offset += dash;
          return el;
        })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-xl font-semibold tabular-nums">{pct}%</span>
        <span className="text-[10px] text-muted">正确率</span>
      </div>
    </div>
  );
}

/**
 * 用时口径：优先会话墙钟（finishedAt − startedAt）；会话没有结束时间时，
 * 退回到逐题作答计时求和；两者都拿不到返回 null，页面不显示用时行。
 */
function sessionDuration(
  session: { startedAt: number; finishedAt: number | null },
  attempts: { elapsedMs: number }[],
): { totalMs: number; avgSec: number | null } | null {
  const wallMs =
    session.finishedAt !== null && session.finishedAt > session.startedAt
      ? session.finishedAt - session.startedAt
      : 0;
  const attemptMs = attempts.reduce((sum, a) => sum + a.elapsedMs, 0);
  const totalMs = wallMs > 0 ? wallMs : attemptMs;
  if (totalMs <= 0) return null;
  return {
    totalMs,
    avgSec: attempts.length > 0 ? Math.max(1, Math.round(totalMs / attempts.length / 1000)) : null,
  };
}

function formatDuration(ms: number): string {
  const totalSec = Math.max(1, Math.round(ms / 1000));
  if (totalSec < 60) return `${totalSec} 秒`;
  const minutes = Math.floor(totalSec / 60);
  if (minutes < 60) {
    const seconds = totalSec % 60;
    return seconds > 0 ? `${minutes} 分 ${seconds} 秒` : `${minutes} 分钟`;
  }
  const hours = Math.floor(minutes / 60);
  const restMinutes = minutes % 60;
  return restMinutes > 0 ? `${hours} 小时 ${restMinutes} 分` : `${hours} 小时`;
}

/** 错题制卡：客观题采用原子化提炼引擎（去题干故事、去选项字母），主观题保留采分点结构。 */
function cardRowFromQuestion(question: Question, userKeys: readonly string[], now: number): CardRow {
  if (isRubricScored(question.type) && question.rubric) {
    const back = [
      `【采分点参考】满分 ${question.rubric.maxScore} 分`,
      ...RUBRIC_DIMENSION_ORDER.map((dim) => {
        const pts = question.rubric!.points.filter((p) => p.dimension === dim);
        if (pts.length === 0) return null;
        return (
          `【${rubricDimensionLabel[dim]}】\n` +
          pts.map((p) => `· ${p.label}（${p.maxScore}分）`).join('\n')
        );
      }).filter(Boolean),
      ...(question.analysis ? [`【整体解析】\n${question.analysis}`] : []),
    ].join('\n\n');
    const title = question.stem.trim().slice(0, 50);
    return {
      id: `cd_q_${question.id}`,
      refType: 'question',
      refId: question.id,
      subjectId: question.subjectId,
      front: title,
      back,
      frontTitle: title,
      backRule: back,
      sourceQuestionId: question.id,
      tags: question.tags,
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
    };
  }

  const draft = distillAtomicCardOffline(question, userKeys);
  return {
    id: `cd_q_${question.id}`,
    refType: 'question',
    refId: question.id,
    subjectId: question.subjectId,
    front: draft.frontTitle,
    back: draft.backRule,
    frontTitle: draft.frontTitle,
    backRule: draft.backRule,
    pitfallNote: draft.pitfallNote,
    sourceQuestionId: question.id,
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
  };
}

export default function PracticeResult() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const [filter, setFilter] = useState<'all' | 'wrong'>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const detail = useLiveQuery(
    async () => {
      if (!sessionId) return null;
      // getSessionDetail 对缺失会话是抛错；先确认存在，让下面的「会话不存在」分支真正可达。
      const session = await db.sessions.get(sessionId);
      if (!session) return null;
      return getSessionDetail(sessionId);
    },
    [sessionId],
  );

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 2400);
    return () => window.clearTimeout(timer);
  }, [notice]);

  if (!sessionId) return null;
  if (detail === undefined) return <p className="p-6 text-sm text-muted">加载中…</p>;
  if (detail === null) {
    return (
      <div className="mx-auto max-w-2xl p-6">
        <p className="text-sm text-bad">会话不存在：{sessionId}</p>
        <Link to="/practice" className="mt-4 inline-block text-sm text-accent hover:underline">
          ← 返回练习
        </Link>
      </div>
    );
  }

  const sid = sessionId;
  const summary = summarize(
    detail.attempts.map((a) => ({ verdict: a.verdict, scoreAwarded: a.scoreAwarded })),
  );
  const attemptByQuestion = new Map(detail.attempts.map((a) => [a.questionId, a]));
  const unansweredCount = detail.session.questionIds.length - detail.attempts.length;

  const isWrong = (v: string) => v === 'wrong' || v === 'partial' || v === 'invalid';

  const wrongQuestions = detail.questions.filter((q) =>
    isWrong(attemptByQuestion.get(q.id)?.verdict ?? 'unanswered'),
  );
  const wrongCount = wrongQuestions.length;

  const rows = detail.questions
    .map((q, i) => {
      const a = attemptByQuestion.get(q.id);
      return { q, i, a, verdict: a?.verdict ?? 'unanswered' };
    })
    .filter((r) => (filter === 'wrong' ? isWrong(r.verdict) : true));

  const duration = sessionDuration(detail.session, detail.attempts);

  async function buildCardsFromWrong() {
    if (busy || wrongQuestions.length === 0) return;
    setBusy(true);
    try {
      const existing = await db.cards.toArray();
      const taken = new Set(
        existing
          .map((c) => c.sourceQuestionId ?? (c.refType === 'question' ? c.refId : null))
          .filter((id): id is string => Boolean(id)),
      );
      const now = Date.now();
      const rowsToAdd: CardRow[] = [];
      for (const q of wrongQuestions) {
        if (taken.has(q.id)) continue;
        taken.add(q.id);
        const userKeys = attemptByQuestion.get(q.id)?.selectedKeys ?? [];
        rowsToAdd.push(cardRowFromQuestion(q, userKeys, now));
      }
      if (rowsToAdd.length > 0) {
        await writeAtomically(['cards'], async () => {
          await db.cards.bulkPut(rowsToAdd);
        });
        setNotice(`已从本组错题提炼 ${rowsToAdd.length} 张原子化记忆卡`);
      } else {
        setNotice('这些错题都已经建过卡了');
      }
    } finally {
      setBusy(false);
    }
  }

  function retryWrong() {
    // 重练错题：/practice?wrongOnly=<sessionId>，由刷题页读取该参数只组本会话的错题；
    // 本页只负责出入口，不在结算页组卷。
    navigate(`/practice?wrongOnly=${encodeURIComponent(sid)}`);
  }

  return (
    <section className="mx-auto max-w-3xl">
      <PageHeader
        title={
          summary.total === 0
            ? '这组题没有作答记录'
            : summary.correct === summary.total &&
                summary.total === detail.session.questionIds.length
              ? '全对'
              : `正确率 ${percent(summary.accuracy)}`
        }
        description="一组练习的结果。答错的题已经进错题目录，可以单独重练。"
      />

      <div className="flex flex-col items-start gap-4 rounded-card border border-line p-4 sm:flex-row sm:items-center sm:gap-5">
        <Ring correct={summary.correct} partial={summary.partial} wrong={summary.wrong} />
        <div className="w-full min-w-0 flex-1">
          <div className="grid max-w-sm grid-cols-2 gap-x-6 gap-y-2 text-sm">
            <p className="flex items-baseline justify-between gap-2">
              <span className="text-muted">正确</span>
              <span className="font-medium tabular-nums text-good">{summary.correct}</span>
            </p>
            <p className="flex items-baseline justify-between gap-2">
              <span className="text-muted">错误</span>
              <span className="font-medium tabular-nums text-bad">{summary.wrong}</span>
            </p>
            <p className="flex items-baseline justify-between gap-2">
              <span className="text-muted">部分</span>
              <span className="font-medium tabular-nums">{summary.partial}</span>
            </p>
            <p className="flex items-baseline justify-between gap-2">
              <span className="text-muted">未答</span>
              <span className="font-medium tabular-nums">
                {summary.unanswered + unansweredCount}
              </span>
            </p>
          </div>
          <p className="mt-2 text-[11px] text-muted">
            共 {detail.session.questionIds.length} 题 · 已答 {summary.total} 题 · 未答不计入正确率分母
          </p>
          {duration ? (
            <p className="mt-1.5 text-[11px] text-muted tabular-nums">
              总用时 {formatDuration(duration.totalMs)}
              {duration.avgSec !== null ? ` · 均题 ${duration.avgSec} 秒` : ''}
            </p>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={retryWrong}
              disabled={wrongCount === 0}
              className={btn.primary}
            >
              重练错题（{wrongCount}）
            </button>
            <button
              type="button"
              onClick={() => void buildCardsFromWrong()}
              disabled={busy || wrongCount === 0}
              className={btn.outline}
            >
              {busy ? '正在制卡…' : '错题一键制卡'}
            </button>
          </div>
          {notice ? (
            <p className="mt-2 text-[11.5px] text-good" role="status">
              {notice}
            </p>
          ) : null}
        </div>
      </div>

      {summary.invalid > 0 ? (
        <p className="mt-3 rounded-lg border border-bad/40 px-3 py-2 text-xs text-bad">
          有 {summary.invalid} 题被判为「题目数据异常」，未计入正确率。请到题库修正答案或选项。
        </p>
      ) : null}

      <div className="mt-5 mb-2 flex items-center justify-between gap-3">
        <h2 className="text-sm font-medium">逐题明细</h2>
        <Segmented
          label="筛选逐题明细"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: `全部 ${detail.questions.length}` },
            { value: 'wrong', label: `错题 ${wrongCount}` },
          ]}
        />
      </div>

      <ul className="divide-y divide-line rounded-xl border border-line">
        {rows.map(({ q, i, a, verdict }) => {
          const v = VERDICT_LABEL[verdict]!;
          const expanded = expandedId === q.id;
          return (
            <li key={q.id} className="px-4 py-3">
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls={`q-answer-${q.id}`}
                onClick={() => setExpandedId(expanded ? null : q.id)}
                className="flex w-full items-start gap-3 text-left"
              >
                <span className="mt-0.5 w-6 shrink-0 text-xs text-muted tabular-nums">
                  {i + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 block text-sm">{q.stem}</span>
                  <span className="mt-1 block text-[11px] text-muted">
                    {isRubricScored(q.type) && q.rubric ? (
                      <>
                        {verdict === 'unanswered' ? (
                          '未作答 · 逐点自评'
                        ) : (
                          <>
                            得分{' '}
                            <span className="tabular-nums font-medium text-ink-2">
                              {formatScore(scoreRubric(q.rubric, a?.rubricVerdicts ?? []).rawScore)} /{' '}
                              {q.rubric.maxScore} 分
                            </span>
                            {' · 逐点自评'}
                          </>
                        )}
                      </>
                    ) : (
                      <>
                        你的答案 {a && a.selectedKeys.length > 0 ? a.selectedKeys.join('') : '—'} · 正确答案{' '}
                        {q.answerKeys.join('')}
                      </>
                    )}
                  </span>
                </span>
                <Badge tone={v.tone}>{v.label}</Badge>
                <Icon
                  name="chevronRight"
                  className={`mt-0.5 h-4 w-4 shrink-0 text-faint transition-transform ${
                    expanded ? 'rotate-90' : ''
                  }`}
                />
              </button>
              {expanded ? (
                isRubricScored(q.type) && q.rubric ? (
                  <div
                    id={`q-answer-${q.id}`}
                    className="mt-3 space-y-3 border-t border-line pt-3 text-xs"
                  >
                    {/* 三段得分条一行一段 + 逐采分点得分与失分原因；扁平结构，不套卡片 */}
                    <RubricBreakdown rubric={q.rubric} verdicts={a?.rubricVerdicts ?? []} />
                    {q.analysis ? (
                      <div className="border-t border-line pt-3">
                        <span className="mb-1 block font-medium text-ink">参考解析</span>
                        <p className="lm-prose whitespace-pre-line text-ink-2">{q.analysis}</p>
                      </div>
                    ) : null}
                    <Link
                      to={`/bank/q/${q.id}`}
                      className="inline-block font-medium text-accent hover:underline"
                    >
                      查看题目详情 →
                    </Link>
                  </div>
                ) : (
                  <div
                    id={`q-answer-${q.id}`}
                    className="mt-2.5 space-y-2 rounded-lg border border-line bg-surface-2 px-3 py-2.5 text-xs"
                  >
                    <p>
                      <span className="text-muted">正确答案</span>{' '}
                      <span className="font-medium text-good">{q.answerKeys.join('、')}</span>
                    </p>
                    {q.analysis ? (
                      <p className="lm-prose whitespace-pre-line text-ink-2">{q.analysis}</p>
                    ) : null}
                    {q.options.some((o) => o.explain) ? (
                      <ul className="space-y-1">
                        {q.options
                          .filter((o) => o.explain)
                          .map((o) => (
                            <li key={o.key} className="lm-prose text-ink-2">
                              <span className="text-muted">{o.key}.</span> {o.explain}
                            </li>
                          ))}
                      </ul>
                    ) : null}
                    {!q.analysis && !q.options.some((o) => o.explain) ? (
                      <p className="text-muted">这道题暂无解析。</p>
                    ) : null}
                    <Link
                      to={`/bank/q/${q.id}`}
                      className="inline-block font-medium text-accent hover:underline"
                    >
                      查看题目详情 →
                    </Link>
                  </div>
                )
              ) : null}
            </li>
          );
        })}
        {rows.length === 0 ? (
          <li className="px-4 py-6 text-center text-sm text-muted">
            {filter === 'wrong' ? '这一组没有错题，保持住。' : '没有可显示的题目。'}
          </li>
        ) : null}
      </ul>

      <div className="mt-6 flex flex-wrap items-center gap-2">
        <Link to="/practice" className={btn.primary}>
          再练一组
        </Link>
        <Link to="/bank" className={btn.outline}>
          回题库
        </Link>
      </div>
    </section>
  );
}