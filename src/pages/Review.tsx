/**
 * 记忆中心 · 今日队列（T2.6 / T2.5 / D7）。
 *
 * 队列口径：state 不是 suspended 且 dueAt <= now 的卡片，按 dueAt 升序就是复习顺序。
 * 「从错题生成卡片」是显式动作，不自动跑：错题建的卡正面是题干快照，
 * 题目后来被订正也不会把已经背过的内容改掉（详见 docs/03-数据字典.md cards 小节）。
 * 建卡写入没有走 repos/useCases：本任务禁止新增文件，事务边界由 writeAtomically(['cards']) 保证。
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { Badge } from '@/components/Badge';
import { PageHeader } from '@/components/PageHeader';
import { btn, sectionTitle } from '@/components/ui';
import { db, writeAtomically } from '@/db/db';
import { formatDateTime } from '@/lib/format';
import type { Card, Question } from '@/schemas';
import { SUBJECT_LABELS } from '@shared/constants';

type QueueSnapshot = {
  due: Card[];
  newCount: number;
  total: number;
  nextDueAt: number | null;
  openWrong: number;
};

const EMPTY: QueueSnapshot = {
  due: [],
  newCount: 0,
  total: 0,
  nextDueAt: null,
  openWrong: 0,
};

/** 卡片背面：答案（带选项原文，光给字母背不住）+ 解析。截到 schema 上限 4000。 */
function cardBack(q: Question): string {
  const answers = q.answerKeys
    .map((key) => {
      const opt = q.options.find((o) => o.key === key);
      return opt ? `${key} · ${opt.text}` : key;
    })
    .join('；');
  const parts = [`答案：${answers}`];
  if (q.analysis.trim()) parts.push(`解析：${q.analysis.trim()}`);
  return parts.join('\n').slice(0, 4000);
}

function Cell({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <div className="px-4 py-3.5">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-0.5 text-2xl leading-tight font-semibold tabular-nums text-ink">{value}</p>
      {hint ? <p className="mt-1 text-[11px] text-muted">{hint}</p> : null}
    </div>
  );
}

export default function Review() {
  const [refreshKey, setRefreshKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const snapshot = useLiveQuery(
    async () => {
      const now = Date.now();
      const [cards, openWrong] = await Promise.all([
        db.cards.toArray(),
        db.wrongItems.where('status').equals('open').count(),
      ]);
      const alive = cards.filter((c) => c.state !== 'suspended');
      const due = alive.filter((c) => c.dueAt <= now).sort((a, b) => a.dueAt - b.dueAt);
      return {
        due,
        newCount: alive.filter((c) => c.state === 'new').length,
        total: cards.length,
        nextDueAt: due.length === 0 && alive.length > 0 ? Math.min(...alive.map((c) => c.dueAt)) : null,
        openWrong,
      };
    },
    [refreshKey],
    EMPTY,
  );

  /** 一事务批量建卡：同题已有卡就跳过，重复点按钮不会产生第二张。 */
  async function generateFromWrong(): Promise<void> {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const now = Date.now();
      const wrongs = await db.wrongItems.where('status').equals('open').toArray();
      const questions = await db.questions.bulkGet(wrongs.map((w) => w.questionId));
      const existing = await db.cards.where('refType').equals('question').toArray();
      const taken = new Set(existing.map((c) => c.refId));

      const rows: Card[] = [];
      wrongs.forEach((w, i) => {
        if (taken.has(w.questionId)) return;
        const q = questions[i];
        if (!q) return;
        taken.add(w.questionId);
        rows.push({
          id: `cd_${q.id}`,
          refType: 'question',
          refId: q.id,
          subjectId: q.subjectId,
          front: q.stem.trim().slice(0, 500),
          back: cardBack(q),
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
      });

      if (rows.length > 0) {
        await writeAtomically(['cards'], async () => {
          await db.cards.bulkAdd(rows);
        });
        setNotice(`新建 ${rows.length} 张卡片，已进入今日队列。`);
      } else {
        setNotice(
          snapshot.openWrong > 0
            ? '这些错题都已经建过卡了，没有新增。'
            : '没有待消错的题，先把练习里答错或半对的题做一组。',
        );
      }
      setRefreshKey((k) => k + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const first = snapshot.due[0];
  const generateButton = (
    <button
      type="button"
      disabled={busy}
      onClick={() => void generateFromWrong()}
      className={btn.outline}
      title="把待消错题面生成记忆卡，已有卡的题自动跳过"
    >
      {busy ? '生成中…' : '从错题生成卡片'}
    </button>
  );

  return (
    <section className="mx-auto max-w-[46rem]">
      <PageHeader
        title="记忆中心"
        description={
          snapshot.total === 0
            ? '错题可以生成记忆卡，卡片按 SM-2 变体排下次到期时间；答得越轻松，间隔拉得越长。'
            : `共 ${snapshot.total} 张卡，其中新卡 ${snapshot.newCount} 张。到期就进队列，没到期的不会提前出现。`
        }
        actions={
          <>
            {first ? (
              <Link to={`/review/card/${first.id}`} className={btn.primary}>
                开始复习
              </Link>
            ) : null}
            <Link to="/wrong" className={btn.quiet}>
              错题中心
            </Link>
          </>
        }
      />

      {notice ? (
        <p className="mb-4 rounded-card border border-line bg-surface-2/60 px-4 py-2.5 text-sm text-ink-2">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p className="mb-4 rounded-card border border-bad/40 bg-bad/5 px-4 py-2.5 text-sm text-bad">
          建卡失败：{error}
        </p>
      ) : null}

      <div className="rounded-card border border-line bg-surface shadow-card">
        <div className="grid grid-cols-3 divide-x divide-line">
          <Cell label="今日到期" value={snapshot.due.length} />
          <Cell label="新卡" value={snapshot.newCount} hint="首次复习间隔最短" />
          <Cell label="卡片总数" value={snapshot.total} />
        </div>
      </div>

      {snapshot.due.length === 0 ? (
        <div className="mt-6 rounded-card border border-line bg-surface-2/50 px-5 py-10 text-center">
          <h2 className="text-base font-medium text-ink">
            {snapshot.total === 0 ? '还没有记忆卡片' : '今天没有到期的卡片'}
          </h2>
          <p className="mx-auto mt-1.5 max-w-[50ch] text-sm leading-relaxed text-muted">
            {snapshot.total === 0
              ? `错题本里有 ${snapshot.openWrong} 道待消错的题，生成卡片后就能按间隔反复回忆；也可以先去练一组题。`
              : snapshot.nextDueAt !== null
                ? `下一张卡在 ${formatDateTime(snapshot.nextDueAt)} 到期。间隔复习靠的是「等一等再回忆」，提前刷完只会让间隔失真。`
                : '所有卡片都被暂停了，去卡片详情看看原因。'}
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {generateButton}
            <Link to="/practice" className={btn.quiet}>
              去练习
            </Link>
          </div>
        </div>
      ) : (
        <>
          <div className="mt-6 flex flex-wrap items-center justify-between gap-2">
            <p className={sectionTitle}>到期卡片 {snapshot.due.length} 张</p>
            {generateButton}
          </div>
          <ul className="mt-3 overflow-hidden rounded-card border border-line bg-surface">
            {snapshot.due.map((card) => (
              <li key={card.id} className="border-b border-line last:border-0">
                <Link
                  to={`/review/card/${card.id}`}
                  className="block px-4 py-3.5 transition-colors hover:bg-surface-2/60"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone="accent">
                      {card.subjectId ? (SUBJECT_LABELS[card.subjectId] ?? card.subjectId) : '未分科目'}
                    </Badge>
                    <Badge tone={card.state === 'new' ? 'warn' : 'neutral'}>
                      {card.state === 'new' ? '新卡' : card.state === 'relearning' ? '重学中' : '复习'}
                    </Badge>
                    {card.lapses > 0 ? <Badge tone="bad">已忘 {card.lapses} 次</Badge> : null}
                  </div>
                  <p className="mt-1.5 line-clamp-2 text-sm leading-relaxed text-ink">{card.front}</p>
                  <p className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-muted tabular-nums">
                    <span>到期 {formatDateTime(card.dueAt)}</span>
                    <span>间隔 {card.intervalDays} 天</span>
                    <span>ease {card.ease.toFixed(2)}</span>
                    <span>已复习 {card.reps} 次</span>
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
