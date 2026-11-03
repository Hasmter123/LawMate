import { useLiveQuery } from 'dexie-react-hooks';

import { db } from '@/db/db';
import { CURRENT_SCHEMA_VERSION } from '@/db/migrations';

const EMPTY = { questions: 0, knowledge: 0, cards: 0, due: 0 };

const PHASE0_CHECKS = [
  { id: 'T0.1', label: 'Vite + React + TS(strict) + Tailwind 工程可运行' },
  { id: 'T0.2', label: 'ESLint / Prettier / Vitest 脚本就绪' },
  { id: 'T0.3', label: 'zod 覆盖全部实体与题库 JSON 规范' },
  { id: 'T0.4', label: 'Dexie v1 建表、事务回滚、迁移骨架' },
  { id: 'T0.5', label: '路由与响应式布局（桌面侧栏 / 手机底栏）' },
  { id: 'T0.6', label: 'PRD、架构、数据字典、ADR 文档' },
];

export default function Dashboard() {
  const stats = useLiveQuery(async () => {
    const [questions, knowledge, cards, due] = await Promise.all([
      db.questions.count(),
      db.knowledgePoints.count(),
      db.cards.count(),
      db.cards.where('dueAt').belowOrEqual(Date.now()).count(),
    ]);
    return { questions, knowledge, cards, due };
  }, [], EMPTY);

  return (
    <section className="mx-auto max-w-4xl">
      <header className="mb-8">
        <p className="text-xs tracking-widest text-accent uppercase">今日</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">开始之前</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          阶段 0 只交付"地基"：路由、数据层与文档。下面这些数字直接读自本机 IndexedDB，
          现在都是 0，因为它们要等题库导入（T1.2）之后才会有内容。
        </p>
      </header>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          { label: '题目', value: stats.questions },
          { label: '知识点', value: stats.knowledge },
          { label: '记忆卡片', value: stats.cards },
          { label: '今日到期', value: stats.due },
        ].map((item) => (
          <div
            key={item.label}
            className="rounded-xl border border-line bg-surface-2/40 px-4 py-3"
          >
            <p className="text-xs text-muted">{item.label}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{item.value}</p>
          </div>
        ))}
      </div>

      <div className="mt-8 rounded-xl border border-line p-5">
        <div className="flex items-baseline justify-between">
          <h2 className="text-sm font-medium">阶段 0 检查清单</h2>
          <span className="text-xs text-muted">数据库 schema v{CURRENT_SCHEMA_VERSION}</span>
        </div>
        <ul className="mt-4 space-y-2.5">
          {PHASE0_CHECKS.map((item) => (
            <li key={item.id} className="flex gap-3 text-sm">
              <span className="mt-0.5 font-mono text-[11px] text-muted">{item.id}</span>
              <span>{item.label}</span>
            </li>
          ))}
        </ul>
        <p className="mt-4 border-t border-line pt-3 text-xs leading-relaxed text-muted">
          下一步是阶段 1：判分纯函数、JSON 题库导入、答题与交卷。在题库导入可用之前，
          题库页会一直是空的——这是刻意的，不会用假数据填充。
        </p>
      </div>
    </section>
  );
}
