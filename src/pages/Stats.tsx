/**
 * 学习统计（T2.8）。
 *
 * 指标一律从 attempts 现算，不读 questions.stats：那是派生计数，判为 invalid 的作答不会累加它，
 * schema 也规定"统计以 verdict 为准"，两套真相迟早漂移。
 * 正确率分母只含计分作答（correct + partial + wrong）：unanswered 根本没答，
 * invalid 是题目数据异常，两者都不该摊进分母，否则正确率会被题面问题污染。
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router-dom';

import { PageHeader } from '@/components/PageHeader';
import { btn, sectionTitle } from '@/components/ui';
import { db } from '@/db/db';
import { percent } from '@/lib/format';
import { SUBJECTS } from '@shared/constants';

type Bucket = {
  code: string;
  name: string;
  attempts: number;
  correct: number;
  scored: number;
  unanswered: number;
  invalid: number;
  wrong: number;
};

type StatsSnapshot = {
  rows: Bucket[];
  total: number;
  correct: number;
  scored: number;
  unanswered: number;
  invalid: number;
  wrong: number;
  sessions: number;
};

/** 题目被删除或导入批次回滚后，历史作答仍在库里，单独归一行，保证表格合计与概览一致。 */
const ORPHAN_NAME = '题目已不在题库';

function newBucket(code: string, name: string): Bucket {
  return { code, name, attempts: 0, correct: 0, scored: 0, unanswered: 0, invalid: 0, wrong: 0 };
}

const EMPTY: StatsSnapshot = {
  rows: [],
  total: 0,
  correct: 0,
  scored: 0,
  unanswered: 0,
  invalid: 0,
  wrong: 0,
  sessions: 0,
};

async function loadStats(): Promise<StatsSnapshot> {
  const [attempts, sessions, openWrong] = await Promise.all([
    db.attempts.toArray(),
    db.sessions.count(),
    db.wrongItems.where('status').equals('open').toArray(),
  ]);

  const rows = SUBJECTS.map((s) => newBucket(s.code, s.name));
  const byCode = new Map<string, Bucket>();
  for (const r of rows) byCode.set(r.code, r);
  const orphan = newBucket('__orphan__', ORPHAN_NAME);

  const ids = Array.from(new Set(attempts.map((a) => a.questionId)));
  const questions = await db.questions.bulkGet(ids);
  const subjectByQuestion = new Map<string, string>();
  for (const q of questions) {
    if (q) subjectByQuestion.set(q.id, q.subjectId);
  }

  for (const a of attempts) {
    const code = subjectByQuestion.get(a.questionId);
    const bucket = (code === undefined ? undefined : byCode.get(code)) ?? orphan;
    bucket.attempts += 1;
    // partial 与 wrong 都算"计过分"，只有 correct 进分子；unanswered / invalid 完全不进分母。
    switch (a.verdict) {
      case 'correct':
        bucket.correct += 1;
        bucket.scored += 1;
        break;
      case 'partial':
      case 'wrong':
        bucket.scored += 1;
        break;
      case 'unanswered':
        bucket.unanswered += 1;
        break;
      case 'invalid':
        bucket.invalid += 1;
        break;
    }
  }

  for (const item of openWrong) {
    const bucket = byCode.get(item.subjectId);
    if (bucket) bucket.wrong += 1;
  }

  const all = rows.concat(orphan);
  const sum = (pick: (b: Bucket) => number) => all.reduce((acc, b) => acc + pick(b), 0);
  return {
    rows: orphan.attempts > 0 ? all : rows,
    total: sum((b) => b.attempts),
    correct: sum((b) => b.correct),
    scored: sum((b) => b.scored),
    unanswered: sum((b) => b.unanswered),
    invalid: sum((b) => b.invalid),
    wrong: openWrong.length,
    sessions,
  };
}

function Stat({ label, value, note }: { label: string; value: string | number; note?: string }) {
  return (
    <div className="px-4 py-3.5">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-0.5 text-2xl leading-tight font-semibold tabular-nums text-ink">{value}</p>
      {note ? <p className="mt-0.5 text-[11px] text-muted tabular-nums">{note}</p> : null}
    </div>
  );
}

export default function Stats() {
  const stats = useLiveQuery(loadStats, [], EMPTY);

  return (
    <section className="mx-auto max-w-[46rem]">
      <PageHeader
        title="学习统计"
        description="所有指标都从本机的作答记录现算，练一次就更新一次，不维护会漂移的冗余计数。"
        actions={
          <Link to="/practice" className={btn.primary}>
            去练习
          </Link>
        }
      />

      {stats.total === 0 ? (
        <div className="rounded-card border border-line bg-surface-2/50 px-5 py-10 text-center">
          <h2 className="text-base font-medium text-ink">还没有作答记录</h2>
          <p className="mx-auto mt-1.5 max-w-[48ch] text-sm leading-relaxed text-muted">
            开一组练习，这里就会统计作答次数、正确率、待消错题，以及每个科目的表现。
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
          <div className="rounded-card border border-line bg-surface shadow-card">
            <div className="grid grid-cols-2 divide-line sm:grid-cols-4 sm:divide-x">
              <Stat label="总作答次数" value={stats.total} />
              <Stat
                label="已答正确率"
                value={percent(stats.correct / stats.scored)}
                note={`计分作答 ${stats.correct} / ${stats.scored}`}
              />
              <Stat label="待消错题" value={stats.wrong} />
              <Stat label="练习场次" value={stats.sessions} />
            </div>
            <p className="border-t border-line px-4 py-3 text-xs leading-relaxed text-muted">
              正确率 = 正确 /（正确 + 部分 + 错误）。未答 {stats.unanswered} 次、题目数据异常{' '}
              {stats.invalid} 次单列，不计入分母。
            </p>
          </div>

          <h2 className={`${sectionTitle} mt-8`}>分科目</h2>
          <div className="mt-3 overflow-x-auto rounded-card border border-line bg-surface">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-line bg-surface-2/50 text-left text-xs text-muted">
                  <th scope="col" className="px-4 py-2.5 font-medium">
                    科目
                  </th>
                  <th scope="col" className="px-4 py-2.5 text-right font-medium">
                    作答数
                  </th>
                  <th scope="col" className="px-4 py-2.5 text-right font-medium">
                    正确数
                  </th>
                  <th scope="col" className="px-4 py-2.5 text-right font-medium">
                    正确率
                  </th>
                  <th scope="col" className="px-4 py-2.5 text-right font-medium">
                    错题数
                  </th>
                </tr>
              </thead>
              <tbody>
                {stats.rows.map((b) => (
                  <tr
                    key={b.code}
                    className={`border-b border-line last:border-0 ${
                      b.attempts === 0 && b.wrong === 0 ? 'text-muted' : 'text-ink'
                    }`}
                  >
                    <th
                      scope="row"
                      className="max-w-[24ch] px-4 py-2.5 text-left font-normal leading-snug"
                    >
                      {b.name}
                    </th>
                    <td className="px-4 py-2.5 text-right tabular-nums">{b.attempts}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{b.correct}</td>
                    <td
                      className="px-4 py-2.5 text-right tabular-nums"
                      title={b.scored > 0 ? `正确 ${b.correct} / 计分作答 ${b.scored}` : undefined}
                    >
                      {percent(b.correct / b.scored)}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{b.wrong}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-muted">
            科目归属按题目所在的科目统计；同一题多次作答每次都计入作答数。
          </p>
        </>
      )}
    </section>
  );
}
