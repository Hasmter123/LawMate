import { Link } from 'react-router-dom';

import { APP_VERSION } from '@shared/constants';

const DECISIONS = [
  ['运行时', 'Hermes 内置 Node 22，依赖只装项目本地'],
  ['代码组织', '单包 + @shared 别名，不上 workspace'],
  ['AI 代理', 'Cloudflare Worker（Key 只存 Worker Secret）'],
  ['多选评分', '法考口径：少选、多选、错选均不得分'],
  ['复习算法', 'SM-2 起步，接口按 FSRS 形状预留'],
  ['设备同步', '仅手动快照导出/导入'],
  ['Obsidian', '单向导入，只读源目录'],
  ['Android', '先 PWA，APK 阶段 4 再评估'],
  ['题库来源', '公开法考真题 + 逐题来源链接，人工核对后启用'],
] as const;

export default function Settings() {
  return (
    <section className="mx-auto max-w-3xl">
      <header className="mb-6">
        <p className="text-xs tracking-widest text-accent uppercase">设置</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">系统</h1>
      </header>

      <div className="divide-y divide-line rounded-xl border border-line">
        <Link to="/settings/data" className="block px-5 py-4 hover:bg-surface-2/60">
          <p className="text-sm font-medium">数据与备份</p>
          <p className="mt-0.5 text-xs text-muted">存储占用、持久化状态、导出与恢复</p>
        </Link>
        <Link to="/settings/ai" className="block px-5 py-4 hover:bg-surface-2/60">
          <p className="text-sm font-medium">AI 服务</p>
          <p className="mt-0.5 text-xs text-muted">代理地址、连通性检测（阶段 3 实现）</p>
        </Link>
      </div>

      <div className="mt-8">
        <h2 className="text-sm font-medium">已锁定的技术决策</h2>
        <dl className="mt-3 divide-y divide-line rounded-xl border border-line text-sm">
          {DECISIONS.map(([k, v]) => (
            <div key={k} className="flex gap-4 px-5 py-2.5">
              <dt className="w-24 shrink-0 text-muted">{k}</dt>
              <dd className="flex-1">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-xs text-muted">
          决策记录见 <code className="font-mono">docs/adr/</code>，每条含选项、利弊与结论。
        </p>
      </div>

      <p className="mt-8 text-xs text-muted">LawMate v{APP_VERSION} · 本地优先 · 数据不出本机</p>
    </section>
  );
}
