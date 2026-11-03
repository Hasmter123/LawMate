import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router-dom';

import { db } from '@/db/db';
import { CURRENT_SCHEMA_VERSION } from '@/db/migrations';

const EMPTY = { questions: 0, reviewed: 0, wrong: 0, sessions: 0, attempts: 0, correct: 0 };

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

export default function Dashboard() {
  const stats = useLiveQuery(async () => {
    const [questions, reviewed, wrong, sessions, attempts] = await Promise.all([
      db.questions.count(),
      db.questions.where('reviewStatus').equals('reviewed').count(),
      db.wrongItems.where('status').equals('open').count(),
      db.sessions.count(),
      db.attempts.toArray(),
    ]);
    return {
      questions,
      reviewed,
      wrong,
      sessions,
      attempts: attempts.length,
      correct: attempts.filter((a) => a.verdict === 'correct').length,
    };
  }, [], EMPTY);

  const accuracy = stats.attempts > 0 ? Math.round((stats.correct / stats.attempts) * 100) : 0;

  return (
    <section className="mx-auto max-w-4xl">
      <header className="mb-8">
        <p className="text-xs tracking-widest text-accent uppercase">今日</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">今日概览</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          数字直接读自本机 IndexedDB。没有可练的题时，先去题库导入并核对。
        </p>
      </header>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          { label: '题目总数', value: stats.questions },
          { label: '已审核', value: stats.reviewed },
          { label: '待消错题', value: stats.wrong },
          { label: '累计作答', value: stats.attempts },
        ].map((item) => (
          <div key={item.label} className="rounded-xl border border-line bg-surface-2/40 px-4 py-3">
            <p className="text-xs text-muted">{item.label}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{item.value}</p>
          </div>
        ))}
      </div>

      <div className="mt-4 flex flex-wrap gap-3 text-sm">
        <Link
          to="/practice"
          className="rounded-lg bg-accent px-4 py-2 font-medium text-white hover:opacity-90"
        >
          开始练习
        </Link>
        <Link to="/bank" className="rounded-lg border border-line px-4 py-2 hover:bg-surface-2">
          去题库
        </Link>
        <Link to="/review" className="rounded-lg border border-line px-4 py-2 hover:bg-surface-2">
          记忆复习（阶段 2）
        </Link>
      </div>

      <p className="mt-3 text-xs text-muted">
        已开 {stats.sessions} 组练习 · 累计答对 {stats.correct} 题
        {stats.attempts > 0 ? ` · 当前正确率 ${accuracy}%` : ''}
      </p>

      <div className="mt-8 rounded-xl border border-line p-5">
        <div className="flex items-baseline justify-between">
          <h2 className="text-sm font-medium">阶段 1 已完成</h2>
          <span className="text-xs text-muted">数据库 schema v{CURRENT_SCHEMA_VERSION}</span>
        </div>
        <ul className="mt-4 space-y-2.5">
          {PHASE_CHECKS.map((item) => (
            <li key={item.id} className="flex gap-3 text-sm">
              <span className="mt-0.5 font-mono text-[11px] text-muted">{item.id}</span>
              <span>{item.label}</span>
            </li>
          ))}
        </ul>
        <p className="mt-4 border-t border-line pt-3 text-xs leading-relaxed text-muted">
          下一步是阶段 2：知识点树、错题中心（数据已在积累，界面待建）、SM-2 记忆卡与今日队列。
        </p>
      </div>
    </section>
  );
}
