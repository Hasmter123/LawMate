import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router-dom';

import { PageHeader } from '@/components/PageHeader';
import { btn } from '@/components/ui';
import { db } from '@/db/db';
import { CURRENT_SCHEMA_VERSION } from '@/db/migrations';

const EMPTY = { questions: 0, practiced: 0, wrong: 0, sessions: 0, attempts: 0, correct: 0 };

const PHASE_CHECKS = [
  { id: 'T1.1', label: '判分纯函数（四题型 × 三档口径，24 条用例）' },
  { id: 'T1.2', label: '题库 JSON 导入：预检报告 → 确认 → 单事务写入' },
  { id: 'T1.3', label: '题库浏览与多维筛选' },
  { id: 'T1.4', label: '作答即落库（刷新可续答）' },
  { id: 'T1.5', label: '练习模式（即时反馈）/ 考试模式（交卷后看结果）' },
  { id: 'T1.6', label: '交卷汇总 + 错题自动入库' },
  { id: 'T1.7', label: '题目详情：逐项解析、来源、争议标记' },
  { id: 'T1.8', label: '组卷（按科目/题型/难度/知识点抽题）' },
  { id: 'T1.9', label: '导出 JSON 与往返一致性' },
  { id: 'T1.10', label: '真实种子题库 77 题，逐题附来源链接' },
];

/** 单个统计格：标签在上、数字在下，数字用等宽数位，四格共用一个外框比四张卡片安静。 */
function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="px-4 py-3.5">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-0.5 text-2xl leading-tight font-semibold tabular-nums text-ink">{value}</p>
    </div>
  );
}

export default function Dashboard() {
  const stats = useLiveQuery(async () => {
    const [questions, practiced, wrong, sessions, attempts] = await Promise.all([
      db.questions.count(),
      db.questions.filter((q) => q.stats.attempts > 0).count(),
      db.wrongItems.where('status').equals('open').count(),
      db.sessions.count(),
      db.attempts.toArray(),
    ]);
    return {
      questions,
      practiced,
      wrong,
      sessions,
      attempts: attempts.length,
      correct: attempts.filter((a) => a.verdict === 'correct').length,
    };
  }, [], EMPTY);

  const accuracy = stats.attempts > 0 ? Math.round((stats.correct / stats.attempts) * 100) : 0;
  const isEmpty = stats.questions === 0;
  const touched = stats.questions > 0 ? Math.round((stats.practiced / stats.questions) * 100) : 0;

  return (
    <section className="mx-auto max-w-[46rem]">
      <PageHeader
        title="今日"
        description="题目和作答记录都存在这台设备的 IndexedDB 里，不经过任何服务器。"
        actions={
          <>
            <Link to="/practice" className={btn.primary}>
              开始练习
            </Link>
            <Link to="/bank" className={btn.outline}>
              题库
            </Link>
          </>
        }
      />

      {isEmpty ? (
        <div className="rounded-card border border-line bg-surface-2/50 px-5 py-6">
          <h2 className="text-lg font-medium text-ink">题库还是空的</h2>
          <p className="mt-1.5 max-w-[54ch] text-sm leading-relaxed text-muted">
            导入一份 JSON 题库就能开始练。导入前会先给你一份预检报告：多少题、哪几道缺来源、有没有重复的题干。
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link to="/bank" className={btn.primary}>
              去导入题库
            </Link>
            <Link to="/practice" className={btn.quiet}>
              先看看怎么组卷
            </Link>
          </div>
        </div>
      ) : (
        <div className="rounded-card border border-line bg-surface shadow-card">
          <div className="grid grid-cols-2 divide-line sm:grid-cols-4 sm:divide-x">
            <Stat label="题目总数" value={stats.questions} />
            <Stat label="练过" value={stats.practiced} />
            <Stat label="待消错题" value={stats.wrong} />
            <Stat label="累计作答" value={stats.attempts} />
          </div>

          <div className="border-t border-line px-4 py-3.5">
            <div className="flex items-baseline justify-between text-xs text-muted">
              <span>题库覆盖</span>
              <span className="tabular-nums">
                {stats.practiced} / {stats.questions} 题 · {touched}%
              </span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-3">
              <div
                className="h-full rounded-full bg-accent"
                style={{ width: `${touched === 0 ? 0 : Math.max(touched, 2)}%` }}
              />
            </div>
            <p className="mt-2.5 text-xs text-muted">
              已开 {stats.sessions} 组练习 · 累计答对 {stats.correct} 题
              {stats.attempts > 0 ? ` · 正确率 ${accuracy}%` : ''}
            </p>
          </div>
        </div>
      )}

      <details className="group mt-8 rounded-card border border-line px-5 py-4">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm text-ink-2">
          <span>开发记录：阶段 1 验收项</span>
          <span className="text-xs text-muted tabular-nums">schema v{CURRENT_SCHEMA_VERSION}</span>
        </summary>
        <ul className="mt-4 space-y-2 border-t border-line pt-4">
          {PHASE_CHECKS.map((item) => (
            <li key={item.id} className="flex gap-3 text-sm">
              <span className="mt-1 w-11 shrink-0 text-[11px] text-muted tabular-nums">
                {item.id}
              </span>
              <span className="text-ink-2">{item.label}</span>
            </li>
          ))}
        </ul>
        <p className="mt-4 border-t border-line pt-3 text-xs leading-relaxed text-muted">
          阶段 2 待做：知识点树、错题中心（数据已在积累）、SM-2 记忆卡与今日队列。
        </p>
      </details>
    </section>
  );
}
