/**
 * 单卡复习（T2.7）：回忆 → 翻答案 → 自评四档 → 排下次到期 → 落一条 reviewLog。
 *
 * 换卡靠外层 `key={cardId}` 重挂载来重置"已翻答案/提交中"，与 PracticeSession 同一手法：
 * 比在 effect 里手动同步内部状态更不容易漏依赖。
 * 一次自评只写一条日志：提交中四档全部禁用，重复点击不会产生第二条。
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { Badge } from '@/components/Badge';
import { btn } from '@/components/ui';
import { db, writeAtomically } from '@/db/db';
import { scheduler } from '@/domain/srs';
import { formatDateTime } from '@/lib/format';
import type { Card, ReviewRating } from '@/schemas';
import { SUBJECT_LABELS } from '@shared/constants';

const RATINGS: { value: ReviewRating; label: string; hint: string }[] = [
  { value: 0, label: '忘记', hint: '今天再学一次' },
  { value: 1, label: '困难', hint: '间隔只小幅拉长' },
  { value: 2, label: '良好', hint: '按 ease 正常推进' },
  { value: 3, label: '容易', hint: '间隔明显拉长' },
];

const STATE_LABELS: Record<Card['state'], string> = {
  new: '新卡',
  learning: '学习中',
  review: '复习',
  relearning: '重学中',
  suspended: '已暂停',
};

/** 日志 id：卡片 + 时刻 + 随机后缀，同一张卡连点两次也不会撞 key。 */
function logId(cardId: string, now: number): string {
  return `rl_${cardId}_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function ReviewPanel({
  cardId,
  onNext,
}: {
  cardId: string;
  onNext: (nextCardId: string | null) => void;
}) {
  const card = useLiveQuery(() => db.cards.get(cardId), [cardId]);
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [startedAt] = useState(() => Date.now());

  async function rate(rating: ReviewRating) {
    if (!card || busy) return;
    setBusy(true);
    setError(null);

    const now = Date.now();
    const prevDueAt = card.dueAt;
    const prevState = card.state;
    const next = scheduler.next(card, rating, now);

    try {
      await writeAtomically(['cards', 'reviewLogs'], async () => {
        await db.cards.update(card.id, {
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
          id: logId(card.id, now),
          cardId: card.id,
          rating,
          prevState,
          nextState: next.state,
          prevDueAt,
          nextDueAt: next.dueAt,
          intervalDays: next.intervalDays,
          elapsedMs: Math.max(0, now - startedAt),
          reviewedAt: now,
        });
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
      return;
    }

    // 刚评过的那张即使又到期也不回流：否则「忘记」会把同一张卡无限重放。
    const rest = await db.cards
      .filter((c) => c.state !== 'suspended' && c.id !== card.id && c.dueAt <= Date.now())
      .sortBy('dueAt');
    onNext(rest[0]?.id ?? null);
  }

  if (card === undefined) {
    return <p className="p-6 text-sm text-muted">加载中…</p>;
  }
  if (!card) {
    return (
      <div className="mx-auto max-w-2xl p-6">
        <p className="text-sm text-bad">卡片不存在：{cardId}</p>
        <Link to="/review" className="mt-4 inline-block text-sm text-accent hover:underline">
          返回记忆中心
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl px-4 pt-4 pb-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone="accent">
            {card.subjectId ? (SUBJECT_LABELS[card.subjectId] ?? card.subjectId) : '未分科目'}
          </Badge>
          <Badge tone={card.state === 'new' ? 'warn' : 'neutral'}>{STATE_LABELS[card.state]}</Badge>
          {card.lapses > 0 ? <Badge tone="bad">已忘 {card.lapses} 次</Badge> : null}
        </div>
        <Link to="/review" className={`${btn.quiet} ml-auto`}>
          退出复习
        </Link>
      </div>

      <article className="mt-4 rounded-card border border-line bg-surface px-5 py-5 shadow-card">
        <h1 className="text-lg leading-relaxed font-medium whitespace-pre-wrap text-ink">
          {card.front}
        </h1>
        <p className="mt-3 text-[11px] text-muted tabular-nums">
          本次到期 {formatDateTime(card.dueAt)} · 当前间隔 {card.intervalDays} 天 · ease{' '}
          {card.ease.toFixed(2)} · 已复习 {card.reps} 次
        </p>

        {revealed ? (
          <div className="mt-4 border-t border-line pt-4">
            <p className="text-xs text-muted">答案与解析</p>
            <p className="mt-1.5 text-sm leading-relaxed whitespace-pre-wrap text-ink-2">
              {card.back || '（这张卡没有背面内容）'}
            </p>
          </div>
        ) : (
          <p className="mt-4 text-xs leading-relaxed text-muted">
            先在脑子里把答案说完整，再翻开对照。没想出来就选「忘记」，别给自己面子。
          </p>
        )}
      </article>

      <div className="sticky bottom-0 -mx-4 mt-5 border-t border-line bg-surface/95 px-4 py-3 backdrop-blur">
        {revealed ? (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {RATINGS.map((r) => (
              <button
                key={r.value}
                type="button"
                disabled={busy}
                onClick={() => void rate(r.value)}
                className={`${btn.outline} h-auto py-2.5`}
                title={r.hint}
              >
                {r.label}
              </button>
            ))}
            {busy ? <p className="col-span-full text-xs text-muted">保存中…</p> : null}
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setRevealed(true)}
            className={`${btn.primary} w-full py-2.5`}
          >
            显示答案
          </button>
        )}
        {error ? <p className="mt-2 text-sm text-bad">保存失败：{error}</p> : null}
      </div>
    </div>
  );
}

export default function ReviewCard() {
  const { cardId } = useParams<{ cardId: string }>();
  const navigate = useNavigate();

  if (!cardId) {
    return (
      <div className="mx-auto max-w-2xl p-6">
        <p className="text-sm text-muted">没有指定卡片。</p>
        <Link to="/review" className="mt-4 inline-block text-sm text-accent hover:underline">
          返回记忆中心
        </Link>
      </div>
    );
  }

  return (
    <ReviewPanel
      key={cardId}
      cardId={cardId}
      onNext={(nextId) =>
        navigate(nextId ? `/review/card/${nextId}` : '/review', { replace: true })
      }
    />
  );
}
