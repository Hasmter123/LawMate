/**
 * 复习：记忆卡片 + 错题本。
 *
 * 两者放一个页面，因为它们是同一条链路的上下游：答错 → 进错题本 → 一键制卡 → 间隔复习。
 * 分段切换，卡片按 SM-2 排期，四档自评一次只写一条日志。
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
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
import { db, writeAtomically } from '@/db/db';
import { scheduler } from '@/domain/srs';
import type { Card as CardRow, Question, ReviewRating, WrongItem } from '@/schemas';
import { SUBJECT_LABELS } from '@shared/constants';

const RATINGS: { value: ReviewRating; label: string; hint: string; tone: string }[] = [
  { value: 0, label: '忘记', hint: '10 分钟', tone: 'text-bad' },
  { value: 1, label: '困难', hint: '1 天', tone: 'text-warn' },
  { value: 2, label: '良好', hint: '3 天', tone: 'text-accent' },
  { value: 3, label: '容易', hint: '7 天', tone: 'text-good' },
];

function logId(cardId: string, at: number): string {
  return `rl_${cardId}_${at}`;
}

export default function ReviewHub() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'mistakes' ? 'mistakes' : 'cards';

  const [flipped, setFlipped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [reviewedThisRound, setReviewedThisRound] = useState(0);
  /** 评分后先让卡片左滑淡出再换卡：160ms 动画 + 数据写入，避免"点完瞬移" */
  const [leaving, setLeaving] = useState(false);

  const snapshot = useLiveQuery(async () => {
    const now = Date.now();
    const [cards, wrongs] = await Promise.all([db.cards.toArray(), db.wrongItems.toArray()]);
    const alive = cards.filter((c) => c.state !== 'suspended');
    const due = alive.filter((c) => c.dueAt <= now).sort((a, b) => a.dueAt - b.dueAt);
    return {
      due,
      cards: alive,
      total: cards.length,
      wrongs: wrongs.filter((w) => w.status === 'open'),
      mastered: wrongs.filter((w) => w.status !== 'open').length,
    };
  }, [], { due: [] as CardRow[], cards: [] as CardRow[], total: 0, wrongs: [] as WrongItem[], mastered: 0 });

  const wrongQuestions = useLiveQuery(async () => {
    const ids = snapshot.wrongs.map((w) => w.questionId);
    if (ids.length === 0) return new Map<string, Question>();
    const rows = await db.questions.bulkGet(ids);
    return new Map(rows.filter((q): q is Question => Boolean(q)).map((q) => [q.id, q]));
  }, [snapshot.wrongs.map((w) => w.questionId).join(',')], new Map<string, Question>());

  const current = snapshot.due[0] ?? null;

  // 换卡时回到正面；用 id 做依赖而不是整个对象，避免 DB 更新把自己翻回去
  useEffect(() => {
    setFlipped(false);
  }, [current?.id]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 2400);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const stats = useMemo(
    () => ({ due: snapshot.due.length, reviewed: reviewedThisRound, total: snapshot.total }),
    [snapshot.due.length, snapshot.total, reviewedThisRound],
  );

  async function rate(rating: ReviewRating) {
    if (!current || busy) return;
    setBusy(true);
    setLeaving(true);
    // 规范：当前卡 translateX(-24px) + opacity 0，160ms；下一张随后微缩放淡入
    await new Promise((resolve) => window.setTimeout(resolve, 150));
    const now = Date.now();
    const next = scheduler.next(current, rating, now);
    try {
      await writeAtomically(['cards', 'reviewLogs'], async () => {
        await db.cards.update(current.id, {
          state: next.state,
          dueAt: next.dueAt,
          intervalDays: next.intervalDays,
          ease: next.ease,
          reps: next.reps,
          lapses: next.lapses,
          lastReviewedAt: now,
          updatedAt: now,
        });
        await db.reviewLogs.add({
          id: logId(current.id, now),
          cardId: current.id,
          rating,
          prevState: current.state,
          nextState: next.state,
          prevDueAt: current.dueAt,
          nextDueAt: next.dueAt,
          intervalDays: next.intervalDays,
          elapsedMs: 0,
          reviewedAt: now,
        });
      });
      setReviewedThisRound((n) => n + 1);
      setFlipped(false);
      setLeaving(false);
    } finally {
      setBusy(false);
    }
  }

  /** 待消错题一键建卡：同题已有卡就跳过，重复点不会产生第二张。 */
  async function buildCardsFromWrong() {
    setBusy(true);
    try {
      const existing = await db.cards.where('refType').equals('question').toArray();
      const taken = new Set(existing.map((c) => c.refId));
      const now = Date.now();
      const rows: CardRow[] = [];
      for (const w of snapshot.wrongs) {
        if (taken.has(w.questionId)) continue;
        const q = wrongQuestions.get(w.questionId);
        if (!q) continue;
        taken.add(w.questionId);
        rows.push({
          id: `cd_${q.id}`,
          refType: 'question',
          refId: q.id,
          subjectId: q.subjectId,
          front: q.stem.trim().slice(0, 500),
          // 背面：先给答案，再列选项，最后是题干解析（种子题库的逐项解析常为空，
          // 只拼 explain 会得到一张全是「A. B. C. D.」的空卡）
          back: [
            `正确答案：${q.answerKeys.join('、')}`,
            ...q.options.map(
              (o) => `${o.key}. ${o.text}${o.explain ? `\n解析：${o.explain}` : ''}`,
            ),
            ...(q.analysis ? [`整体解析：${q.analysis}`] : []),
          ].join('\n\n'),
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
          await db.cards.bulkAdd(rows);
        });
        setNotice(`新建 ${rows.length} 张卡片`);
      } else {
        setNotice('这些错题都已经建过卡了');
      }
    } finally {
      setBusy(false);
    }
  }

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

      <Card className="grid grid-cols-3 divide-x divide-surface-3 py-3 text-center">
        <div>
          <div className="text-lg font-bold text-accent tabular-nums">{stats.due}</div>
          <div className="text-[11px] text-muted">今日到期</div>
        </div>
        <div>
          <div className="text-lg font-bold text-ink tabular-nums">{stats.reviewed}</div>
          <div className="text-[11px] text-muted">本轮已学</div>
        </div>
        <div>
          <div className="text-lg font-bold text-ink tabular-nums">{stats.total}</div>
          <div className="text-[11px] text-muted">卡片总数</div>
        </div>
      </Card>

      {tab === 'cards' ? (
        current ? (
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
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <SubjectPill name={SUBJECT_LABELS[current.subjectId ?? ''] ?? '题目'} />
                      <span className="text-[11.5px] text-muted">
                        {current.state === 'new' ? '新卡' : `第 ${current.reps + 1} 次`}
                      </span>
                    </div>
                    <span className="text-[11px] text-faint lm-mono">ease {current.ease.toFixed(1)}</span>
                  </div>
                  <p className="lm-prose py-4 text-center font-display text-[16px] leading-relaxed font-bold text-ink">
                    {current.front}
                  </p>
                  <p className="text-center text-[11.5px] text-faint">点击查看解析</p>
                </button>

                <div
                  className={`lm-card lm-flip-face min-h-[248px] space-y-2 overflow-y-auto border-accent/25 p-5 ${
                    flipped ? '' : 'pointer-events-none opacity-0'
                  }`}
                  data-face="back"
                >
                  <div className="flex items-center justify-between border-b border-surface-2 pb-2">
                    <span className="text-[11.5px] font-semibold text-accent">参考解析</span>
                    <button
                      type="button"
                      onClick={() => setFlipped(false)}
                      className="text-[11px] text-faint"
                    >
                      翻回正面
                    </button>
                  </div>
                  <p className="lm-prose text-[13px] leading-relaxed whitespace-pre-line text-ink">
                    {current.back || '这道题暂无逐项解析，建议回到题目详情页核对。'}
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-4 gap-2">
              {RATINGS.map((r) => (
                <button
                  key={r.value}
                  type="button"
                  disabled={busy}
                  onClick={() => rate(r.value)}
                  className="rounded-ctl border border-line bg-card py-2 text-center transition-colors hover:border-accent/50 disabled:opacity-50"
                >
                  <div className={`text-[12px] font-semibold ${r.tone}`}>{r.label}</div>
                  <div className="text-[10px] text-faint">{r.hint}</div>
                </button>
              ))}
            </div>

            {snapshot.due.length > 1 ? (
              <p className="text-center text-[11.5px] text-faint">
                队列里还有 {snapshot.due.length - 1} 张到期卡片
              </p>
            ) : null}
          </div>
        ) : (
          <EmptyState
            icon="brain"
            title={snapshot.total === 0 ? '还没有记忆卡片' : '今天没有到期卡片'}
            body={
              snapshot.total === 0
                ? '刷题答错的题可以一键制卡；系统会按 SM-2 间隔记忆安排复习。'
                : '下一张卡还没到期。等一等，或者先去消几道错题。'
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
        )
      ) : (
        <div className="space-y-3">
          {snapshot.wrongs.length === 0 ? (
            <EmptyState
              icon="wrong"
              title="错题本是空的"
              body="练一组题，答错的题目会自动进来；连续答对到上国会自动转为「已掌握」。"
              action={<Button onClick={() => navigate('/practice')}>去刷一组题</Button>}
            />
          ) : (
            <>
              <div className="flex items-center justify-between">
                <span className="text-[11.5px] text-faint">
                  待消错 {snapshot.wrongs.length} · 已掌握 {snapshot.mastered}
                </span>
                <Button variant="ghost" onClick={buildCardsFromWrong} disabled={busy}>
                  一键制卡
                </Button>
              </div>
              {snapshot.wrongs.map((w) => {
                const q = wrongQuestions.get(w.questionId);
                return (
                  <Card key={w.id} className="space-y-2.5 p-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <SubjectPill name={SUBJECT_LABELS[w.subjectId ?? ''] ?? '题目'} />
                        <span className="text-[11.5px] text-muted lm-mono">
                          错 {w.wrongCount} 次 · 连对 {w.consecutiveCorrect}/3
                        </span>
                      </div>
                      <StatusPill tone="bad">待消错</StatusPill>
                    </div>
                    <p className="lm-prose line-clamp-2 text-[13px] leading-relaxed font-medium text-ink">
                      {q?.stem ?? '（题目已被删除）'}
                    </p>
                    <div className="flex items-center justify-between border-t border-surface-2 pt-2">
                      <button
                        type="button"
                        onClick={() => navigate(`/bank/q/${w.questionId}`)}
                        className="text-[12px] font-semibold text-accent"
                      >
                        重做此题 →
                      </button>
                      <span className="text-[11px] text-faint">连续答对后自动归档</span>
                    </div>
                  </Card>
                );
              })}
            </>
          )}
        </div>
      )}

      {notice ? (
        <p className="lm-toast" role="status">
          {notice}
        </p>
      ) : null}
    </div>
  );
}
