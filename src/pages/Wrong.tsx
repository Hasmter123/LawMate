/**
 * 错题中心（T2.3 的只读部分）。
 *
 * 数据由练习交卷时自动写入（见 useCases/practice.ts 的 updateWrongItem）：
 * 同一道题只保留一条记录，错多次只累加 wrongCount，连对到达阈值转 mastered。
 * 本页只读不写——错题状态的变化只能由作答结果驱动，不能由列表按钮随手改写。
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { Badge } from '@/components/Badge';
import { PageHeader } from '@/components/PageHeader';
import { btn, sectionTitle } from '@/components/ui';
import { db } from '@/db/db';
import { formatDateTime } from '@/lib/format';
import type { WrongItem } from '@/schemas';
import { SUBJECT_LABELS, SUBJECTS } from '@shared/constants';

type WrongRow = {
  item: WrongItem;
  stem: string;
  subjectId: string;
};

type WrongSnapshot = {
  rows: WrongRow[];
  openCount: number;
  total: number;
};

const EMPTY: WrongSnapshot = { rows: [], openCount: 0, total: 0 };

const STATUS_LABELS: Record<WrongItem['status'], string> = {
  open: '待消错',
  mastered: '已掌握',
  ignored: '已忽略',
};

const MISSING_STEM = '（这道题已不在题库里：可能被删除，或所在导入批次已回滚）';

export default function Wrong() {
  const [subject, setSubject] = useState('');
  const [includeMastered, setIncludeMastered] = useState(false);

  const snapshot = useLiveQuery(async () => {
    const items = await db.wrongItems.toArray();
    const questions = await db.questions.bulkGet(items.map((i) => i.questionId));
    const rows: WrongRow[] = items.map((item, i) => {
      const question = questions[i];
      return {
        item,
        stem: question?.stem ?? MISSING_STEM,
        subjectId: item.subjectId,
      };
    });
    rows.sort((a, b) => b.item.lastWrongAt - a.item.lastWrongAt);
    return {
      rows: includeMastered ? rows : rows.filter((r) => r.item.status === 'open'),
      openCount: rows.filter((r) => r.item.status === 'open').length,
      total: rows.length,
    };
  }, [includeMastered], EMPTY);

  const counts: Record<string, number> = {};
  for (const r of snapshot.rows) counts[r.subjectId] = (counts[r.subjectId] ?? 0) + 1;
  const codes: string[] = SUBJECTS.map((s) => s.code).filter((c) => (counts[c] ?? 0) > 0);
  for (const code of Object.keys(counts)) {
    if (!codes.includes(code)) codes.push(code);
  }
  const visible = subject ? snapshot.rows.filter((r) => r.subjectId === subject) : snapshot.rows;

  return (
    <section className="mx-auto max-w-[46rem]">
      <PageHeader
        title="错题中心"
        description={
          snapshot.total === 0
            ? '答错的题会自动进这里，同一题只留一条记录。连续答对到位后自动转为「已掌握」，不删除，保留“曾经错过”这个事实。'
            : `待消错 ${snapshot.openCount} 条，已掌握或已忽略 ${snapshot.total - snapshot.openCount} 条。`
        }
        actions={
          <Link to="/practice" className={btn.primary}>
            去练习
          </Link>
        }
      />

      {snapshot.total === 0 ? (
        <div className="rounded-card border border-line bg-surface-2/50 px-5 py-10 text-center">
          <h2 className="text-base font-medium text-ink">还没有错题记录</h2>
          <p className="mx-auto mt-1.5 max-w-[48ch] text-sm leading-relaxed text-muted">
            练一组题，答错或半对的题目会自动进错题本；后来在练习里连续答对到位，就会自动转为「已掌握」。
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Link to="/practice" className={btn.primary}>
              去练习
            </Link>
            <Link to="/bank" className={btn.quiet}>
              先看看题库
            </Link>
          </div>
        </div>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSubject('')}
              className={`rounded-ctl border px-3 py-1.5 text-sm transition-colors ${
                subject === ''
                  ? 'border-accent bg-accent-soft text-ink'
                  : 'border-line text-muted hover:border-line-strong hover:bg-surface-2'
              }`}
            >
              全部科目
              <span className="ml-1.5 text-xs tabular-nums text-muted">{snapshot.rows.length}</span>
            </button>
            {codes.map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => setSubject(code)}
                className={`rounded-ctl border px-3 py-1.5 text-sm transition-colors ${
                  subject === code
                    ? 'border-accent bg-accent-soft text-ink'
                    : 'border-line text-muted hover:border-line-strong hover:bg-surface-2'
                }`}
              >
                {SUBJECT_LABELS[code] ?? code}
                <span className="ml-1.5 text-xs tabular-nums text-muted">{counts[code] ?? 0}</span>
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setIncludeMastered((v) => !v);
                setSubject('');
              }}
              className={`${btn.quiet} ml-auto`}
              title="已掌握的错题不删除，只在这里默认收起"
            >
              {includeMastered ? '只看待消错' : '含已掌握'}
            </button>
          </div>

          <p className={sectionTitle}>错题 {visible.length} 条</p>

          {visible.length === 0 ? (
            <div className="mt-3 rounded-card border border-line bg-surface-2/50 px-5 py-8 text-center">
              <p className="text-sm text-ink-2">
                {subject ? `${SUBJECT_LABELS[subject] ?? subject}暂时没有错题。` : '这个状态下没有错题。'}
              </p>
              <button
                type="button"
                onClick={() => {
                  setSubject('');
                  setIncludeMastered(false);
                }}
                className={`${btn.quiet} mt-2`}
              >
                清除筛选
              </button>
            </div>
          ) : (
            <ul className="mt-3 overflow-hidden rounded-card border border-line bg-surface">
              {visible.map(({ item, stem, subjectId }) => (
                <li key={item.id} className="border-b border-line last:border-0">
                  <Link
                    to={`/bank/q/${item.questionId}`}
                    className="block px-4 py-3.5 transition-colors hover:bg-surface-2/60"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone="accent">{SUBJECT_LABELS[subjectId] ?? subjectId}</Badge>
                      <Badge tone={item.status === 'open' ? 'warn' : 'good'}>
                        {STATUS_LABELS[item.status]}
                      </Badge>
                      {item.wrongCount >= 3 ? (
                        <Badge tone="bad" title="同一题错 3 次以上，建议优先重练">
                          反复错
                        </Badge>
                      ) : null}
                    </div>
                    <p className="mt-1.5 line-clamp-2 text-sm leading-relaxed text-ink">{stem}</p>
                    <p className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-muted">
                      <span className="tabular-nums">错 {item.wrongCount} 次</span>
                      <span className="tabular-nums">连对 {item.consecutiveCorrect} 次</span>
                      <span className="tabular-nums">最近答错 {formatDateTime(item.lastWrongAt)}</span>
                      <span className="tabular-nums">首次 {formatDateTime(item.firstWrongAt)}</span>
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
