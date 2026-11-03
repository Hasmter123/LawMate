export default function SettingsAi() {
  return (
    <section className="mx-auto max-w-3xl">
      <header className="mb-6">
        <p className="text-xs tracking-widest text-accent uppercase">设置 / AI</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">AI 服务</h1>
      </header>

      <div className="rounded-xl border border-line p-5">
        <dl className="grid grid-cols-2 gap-y-2 text-sm">
          <dt className="text-muted">代理方式</dt>
          <dd>Cloudflare Worker</dd>
          <dt className="text-muted">密钥存放</dt>
          <dd>Worker Secret（前端代码中不存在任何 Key）</dd>
          <dt className="text-muted">状态</dt>
          <dd className="text-muted">阶段 3 接入</dd>
        </dl>
      </div>

      <div className="mt-4 rounded-xl border border-dashed border-line bg-surface-2/50 p-5">
        <p className="text-sm leading-relaxed text-muted">
          为什么必须走后端代理：API Key 一旦打进浏览器 bundle，任何拿到页面的人都能提取。
          因此前端只调用 Worker 域名，Key 留在 Worker 环境变量里，并在此处只记录调用审计。
        </p>
        <ul className="mt-3 space-y-1.5 text-sm text-muted">
          <li>· AI 生成内容一律 draft，必须人工审核后才进正式题库</li>
          <li>· 审核页并排显示所引法条原文，避免"看起来像真的"</li>
          <li>· 每次调用记录模型、token 用量与结果状态，便于控成本</li>
        </ul>
      </div>
    </section>
  );
}
