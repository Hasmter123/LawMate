import { useEffect, useState } from 'react';

import { formatBytes, requestPersistentStorage, type StorageStatus } from '@/lib/storage';

export default function SettingsData() {
  const [status, setStatus] = useState<StorageStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    requestPersistentStorage()
      .then((s) => {
        if (!cancelled) setStatus(s);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section className="mx-auto max-w-3xl">
      <header className="mb-6">
        <p className="text-xs tracking-widest text-accent uppercase">设置 / 数据</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">数据与备份</h1>
      </header>

      <div className="rounded-xl border border-line p-5">
        <h2 className="text-sm font-medium">浏览器存储</h2>
        {error ? (
          <p className="mt-2 text-sm text-bad">无法读取存储状态：{error}</p>
        ) : (
          <dl className="mt-3 grid grid-cols-2 gap-y-2 text-sm">
            <dt className="text-muted">是否申请持久化</dt>
            <dd>{status ? (status.persisted ? '已持久化' : '未授予（可能被系统清理）') : '检测中…'}</dd>
            <dt className="text-muted">已用空间</dt>
            <dd className="tabular-nums">{status ? formatBytes(status.usageBytes) : '—'}</dd>
            <dt className="text-muted">配额上限</dt>
            <dd className="tabular-nums">{status ? formatBytes(status.quotaBytes) : '—'}</dd>
          </dl>
        )}
      </div>

      <div className="mt-4 rounded-xl border border-dashed border-line bg-surface-2/50 p-5">
        <h2 className="text-sm font-medium">导出 / 恢复 · 尚未实现</h2>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          全量快照导出与恢复在 T3.7 实现；题库 JSON 的导入导出分别在 T1.2、T1.9。
          在此之前请勿把这里当作备份工具。
        </p>
        <p className="mt-3 text-xs leading-relaxed text-muted">
          注意：手动导出/导入用于换机与冷备份，<strong className="font-medium">不是同步</strong>。
          两端各自刷题再合并会产生冲突，阶段 4 再评估同步方案。
        </p>
      </div>
    </section>
  );
}
