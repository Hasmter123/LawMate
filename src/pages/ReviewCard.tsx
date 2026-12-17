/**
 * 单卡复习（T2.7）：回忆 → 翻答案/揭晓遮字 → 自评四档 → 排下次到期 → 落一条 reviewLog。
 *
 * - 支持标准问答/原子卡与法定期间遮字挖空（Cloze）卡；
 * - 桌面端快捷键：Enter / Space 揭晓答案，1–4 自评，S 收藏标星，C 切换法典速查抽屉。
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { Badge } from '@/components/Badge';
import { StatuteDrawer } from '@/components/question/StatuteDrawer';
import { AtomicRuleText } from '@/components/review/AtomicRuleText';
import { ClozeText, ContrastNoteBox } from '@/components/review/ClozeText';
import { SourceQuestionSheet } from '@/components/review/SourceQuestionSheet';
import { btn } from '@/components/ui';
import { db } from '@/db/db';
import { resolveCardView } from '@/domain/atomicCard';
import { haptic } from '@/domain/haptic';
import { isTypingInEditable } from '@/domain/keyboard';
import { isLeech, previewRatingIntervals } from '@/domain/reviewQueue';
import { formatDateTime } from '@/lib/format';
import type { Card, ReviewRating } from '@/schemas';
import { submitCardReview, toggleCardFavorite } from '@/useCases/review';
import { SUBJECT_LABELS } from '@shared/constants';

const RATINGS: { value: ReviewRating; label: string; keyHint: string }[] = [
  { value: 0, label: '忘记', keyHint: '1' },
  { value: 1, label: '困难', keyHint: '2' },
  { value: 2, label: '良好', keyHint: '3' },
  { value: 3, label: '容易', keyHint: '4' },
];

const STATE_LABELS: Record<Card['state'], string> = {
  new: '新卡',
  learning: '学习中',
  review: '复习',
  relearning: '重学中',
  suspended: '已暂停',
};

function ReviewPanel({
  cardId,
  onNext,
}: {
  cardId: string;
  onNext: (nextCardId: string | null) => void;
}) {
  const card = useLiveQuery(() => db.cards.get(cardId), [cardId]);
  const linkedQuestionId = card ? resolveCardView(card).sourceQuestionId : null;
  const sourceQuestionExists = useLiveQuery(
    async () => {
      if (!linkedQuestionId) return false;
      const row = await db.questions.get(linkedQuestionId);
      return Boolean(row);
    },
    [linkedQuestionId],
    false,
  );
  const [revealed, setRevealed] = useState(false);
  const [revealedBlanks, setRevealedBlanks] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sourceQuestionId, setSourceQuestionId] = useState<string | null>(null);
  const [statuteOpen, setStatuteOpen] = useState(false);
  const [startedAt] = useState(() => Date.now());

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 2000);
    return () => window.clearTimeout(t);
  }, [notice]);

  const rate = useCallback(
    async (rating: ReviewRating) => {
      if (!card || busy) return;
      setBusy(true);
      setError(null);

      const now = Date.now();
      try {
        await submitCardReview({
          card,
          rating,
          elapsedMs: Math.max(0, now - startedAt),
          now,
        });
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        setBusy(false);
        return;
      }

      const rest = await db.cards
        .filter((c) => c.state !== 'suspended' && c.id !== card.id && c.dueAt <= Date.now())
        .sortBy('dueAt');
      onNext(rest[0]?.id ?? null);
    },
    [busy, card, onNext, startedAt],
  );

  const handleToggleFavorite = useCallback(async () => {
    if (!card || busy) return;
    const favored = await toggleCardFavorite(card.id);
    setNotice(favored ? '已加入收藏标签' : '已取消收藏标签');
  }, [busy, card]);

  // 桌面端全局快捷键（检查 document.activeElement，避免输入框打字误触）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingInEditable(e)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const upper = e.key.toUpperCase();
      if (upper === 'C') {
        e.preventDefault();
        setStatuteOpen((v) => !v);
        return;
      }
      if (statuteOpen || sourceQuestionId) return;

      if (upper === 'S' && card) {
        e.preventDefault();
        void handleToggleFavorite();
        return;
      }
      if ((e.code === 'Space' || e.key === 'Enter') && card && !revealed) {
        e.preventDefault();
        setRevealed(true);
        return;
      }
      if (revealed && card && !busy) {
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
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, card, handleToggleFavorite, rate, revealed, sourceQuestionId, statuteOpen]);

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

  const view = resolveCardView(card);
  const isCloze = view.cardType === 'cloze';
  const isLegacyCard = !isCloze && view.needsRefactor;
  const hadSourceQuestion =
    Boolean(view.sourceQuestionId) || card.refType === 'question' || card.id.startsWith('cd_q_');
  const isFavored = (card.tags ?? []).includes('收藏');

  function handleRevealBlank(blankIdx: number, totalBlanks: number) {
    haptic(10);
    setRevealedBlanks((prev) => {
      const next = prev.includes(blankIdx) ? prev : [...prev, blankIdx];
      if (totalBlanks <= 1 || next.length >= totalBlanks) {
        setRevealed(true);
      }
      return next;
    });
  }

  return (
    <div className="mx-auto max-w-2xl px-4 pt-4 pb-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone="accent">
            {card.subjectId ? (SUBJECT_LABELS[card.subjectId] ?? card.subjectId) : '未分科目'}
          </Badge>
          {isCloze ? <Badge tone="warn">遮字自测</Badge> : null}
          {isLegacyCard ? (
            <span className="shrink-0 whitespace-nowrap rounded border border-line bg-surface-2/80 px-1.5 py-0.5 text-[10.5px] text-faint">
              待重构
            </span>
          ) : null}
          <Badge tone={card.state === 'new' ? 'warn' : 'neutral'}>{STATE_LABELS[card.state]}</Badge>
          {isFavored ? <Badge tone="accent">★ 收藏</Badge> : null}
          {card.lapses > 0 ? (
            <Badge tone="bad">
              {isLeech(card) ? `易忘 · 已忘 ${card.lapses} 次` : `已忘 ${card.lapses} 次`}
            </Badge>
          ) : null}
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleToggleFavorite()}
            className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-ctl border border-line bg-card px-3 text-xs text-muted hover:text-accent"
            title="快捷键 S 收藏/取消收藏"
          >
            {isFavored ? '已收藏' : '收藏'}
          </button>
          <button
            type="button"
            onClick={() => setStatuteOpen(true)}
            className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-ctl border border-line bg-card px-3 text-xs text-muted hover:text-accent"
            title="快捷键 C 打开/关闭法典抽屉"
          >
            查法条
          </button>
          <Link
            to="/review"
            className={`${btn.quiet} inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap`}
          >
            退出复习
          </Link>
        </div>
      </div>

      <article className="mt-4 rounded-card border border-line bg-surface px-5 py-5 shadow-card">
        {isCloze ? (
          <ClozeText
            text={card.front}
            revealed={revealed}
            revealedBlanks={revealedBlanks}
            onRevealBlank={handleRevealBlank}
          />
        ) : isLegacyCard ? (
          <details open className="rounded-ctl border border-line/80 bg-card/70 p-3">
            <summary className="cursor-pointer text-[11.5px] font-medium text-muted select-none">
              历史旧卡内容（完整保留，可折叠/滚动阅读）
            </summary>
            <div className="mt-2 max-h-52 overflow-y-auto pr-1 text-left text-[14.5px] leading-[1.68] whitespace-pre-wrap text-ink">
              {view.title}
            </div>
          </details>
        ) : (
          <h1 className="text-center text-[17px] leading-relaxed font-semibold whitespace-pre-wrap text-ink">
            {view.title}
          </h1>
        )}

        <p className="mt-3 text-center text-[11px] text-muted tabular-nums">
          本次到期 {formatDateTime(card.dueAt)} · 当前间隔 {card.intervalDays} 天 · ease{' '}
          {card.ease.toFixed(2)} · 已复习 {card.reps} 次
        </p>

        {revealed ? (
          <div className="lm-rise mt-4 space-y-3 border-t border-line pt-4">
            {isCloze && view.contrastNote ? <ContrastNoteBox note={view.contrastNote} /> : null}
            {view.rule ? (
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-accent">
                  {isCloze ? '规范依据与要点' : '核心规则与法条依据'}
                </p>
                {isLegacyCard ? (
                  <div className="max-h-56 overflow-y-auto rounded-ctl border border-line/70 bg-card/60 p-3 text-[14px] leading-[1.65] whitespace-pre-wrap text-ink-2">
                    {view.rule}
                  </div>
                ) : (
                  <AtomicRuleText text={view.rule} />
                )}
              </div>
            ) : null}
            {view.pitfall ? (
              <div className="rounded-ctl border border-warn/35 bg-warn-soft px-3 py-2 text-xs leading-relaxed text-ink-2">
                <span className="mr-1.5 font-semibold text-warn">踩坑提示：</span>
                <span>{view.pitfall}</span>
              </div>
            ) : null}
            {view.lawSource || view.lawRef ? (
              <div className="flex flex-wrap items-center gap-1.5 rounded-ctl border border-line bg-surface-2/40 px-3 py-2 text-[11.5px] text-muted">
                {view.effectiveStatus ? (
                  <Badge tone={view.effectiveStatus === '现行有效' ? 'good' : 'warn'}>
                    {view.effectiveStatus}
                  </Badge>
                ) : null}
                <span>依据：{view.lawSource || view.lawRef}</span>
              </div>
            ) : null}
            {view.sourceQuestionId && sourceQuestionExists ? (
              <div className="border-t border-line/60 pt-2.5 text-right">
                <button
                  type="button"
                  onClick={() => setSourceQuestionId(view.sourceQuestionId)}
                  className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-ctl border border-line bg-card px-3.5 text-xs font-medium text-muted hover:border-accent/50 hover:text-accent"
                >
                  查看关联原题
                </button>
              </div>
            ) : hadSourceQuestion ? (
              <div className="border-t border-line/60 pt-2.5 text-right">
                <span className="inline-flex min-h-[32px] items-center whitespace-nowrap text-xs text-faint">
                  关联原题已移除
                </span>
              </div>
            ) : null}
          </div>
        ) : (
          <p className="mt-4 text-center text-xs leading-relaxed text-muted">
            {isCloze
              ? '先回忆遮挡的法定期间或关键数字，点击胶囊或按 Space / Enter 揭晓答案。'
              : '先在脑子里把核心规范说完整，再翻开对照。没想出来就选「忘记」，别给自己面子。'}
          </p>
        )}
      </article>

      <SourceQuestionSheet
        questionId={sourceQuestionId}
        onClose={() => setSourceQuestionId(null)}
      />

      <StatuteDrawer open={statuteOpen} onClose={() => setStatuteOpen(false)} />

      <div className="sticky bottom-0 -mx-4 mt-5 border-t border-line bg-surface/95 px-4 py-3 backdrop-blur">
        {revealed ? (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {(() => {
              const previews = previewRatingIntervals(card, Date.now());
              return RATINGS.map((r) => (
                  <button
                    key={r.value}
                    type="button"
                    disabled={busy}
                    onClick={() => void rate(r.value)}
                    className={`${btn.outline} flex min-h-[48px] min-w-[48px] shrink-0 flex-col items-center justify-center whitespace-nowrap py-2`}
                  >
                  <span>
                    {r.label}{' '}
                    <span className="hidden text-[10.5px] font-normal text-faint sm:inline">
                      [{r.keyHint}]
                    </span>
                  </span>
                  <span className="text-[11px] font-normal text-muted">
                    {previews[r.value].label}
                  </span>
                </button>
              ));
            })()}
            {busy ? <p className="col-span-full text-xs text-muted">保存中…</p> : null}
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setRevealed(true)}
            className={`${btn.primary} min-h-[48px] w-full shrink-0 whitespace-nowrap py-2.5`}
          >
            {isCloze ? '揭晓答案' : '显示答案'}
          </button>
        )}
        <p className="mt-2 hidden text-center text-[11px] text-faint sm:block">
          Space / Enter 翻面揭晓 · 1-4 评分 · S 收藏 · C 查法条
        </p>
        {error ? <p className="mt-2 text-sm text-bad">保存失败：{error}</p> : null}
      </div>

      {notice ? (
        <p className="lm-toast" role="status">
          {notice}
        </p>
      ) : null}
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
