import { useEffect, useState } from 'react';

import { btn, sectionTitle } from '@/components/ui';
import { CURRENT_SCHEMA_VERSION, db, writeAtomically, type TableName } from '@/db/db';
import { formatBytes, requestPersistentStorage, type StorageStatus } from '@/lib/storage';
import { saveJson } from '@/useCases/exportBank';

interface Snapshot {
  schemaVersion: number | null;
  exportedAt: string | null;
  tables: Record<string, unknown[]>;
}

interface RestoredTable {
  name: string;
  count: number;
}

/** 只校验快照的外壳；行内容原样交给 IndexedDB，字段合法性由表结构与迁移负责。 */
function readSnapshot(raw: unknown): Snapshot {
  if (typeof raw !== 'object' || raw === null) throw new Error('文件内容不是一个 JSON 对象');
  const obj = raw as Record<string, unknown>;
  if (obj.app !== 'lawmate') throw new Error('缺少 app:"lawmate"，这不是 LawMate 的快照文件');
  const tables = obj.tables;
  if (typeof tables !== 'object' || tables === null || Array.isArray(tables)) {
    throw new Error('快照缺少 tables 对象');
  }
  const rows: Record<string, unknown[]> = {};
  for (const [name, list] of Object.entries(tables as Record<string, unknown>)) {
    if (!Array.isArray(list)) throw new Error(`快照里的表 ${name} 不是行数组`);
    rows[name] = list;
  }
  return {
    schemaVersion: typeof obj.schemaVersion === 'number' ? obj.schemaVersion : null,
    exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : null,
    tables: rows,
  };
}

function reason(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** 文件名用的时间戳（UTC，与 exportedAt 同口径）：20261112-083015。 */
function fileStamp(): string {
  return new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
}

export default function SettingsData() {
  const [status, setStatus] = useState<StorageStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'export' | 'restore' | null>(null);
  const [restored, setRestored] = useState<RestoredTable[]>([]);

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

  async function handleExport() {
    setBusy('export');
    setSnapshotError(null);
    setMessage(null);
    setRestored([]);
    try {
      const tables: Record<string, unknown[]> = {};
      for (const table of db.tables) {
        tables[table.name] = await table.toArray();
      }
      const total = Object.values(tables).reduce((sum, rows) => sum + rows.length, 0);
      const outcome = await saveJson(
        {
          app: 'lawmate',
          schemaVersion: CURRENT_SCHEMA_VERSION,
          exportedAt: new Date().toISOString(),
          tables,
        },
        `fayan_backup_${fileStamp()}.json`,
      );
      if (outcome === 'cancelled') {
        setMessage(null);
      } else {
        // 「我的」页的备份提醒读这个键；只在真的存下来之后写，取消分享不算备份
        localStorage.setItem('lawmate.lastBackupAt', String(Date.now()));
        setMessage(
          outcome === 'shared'
            ? `已保存到「文件」：${db.tables.length} 张表、${total} 条记录。`
            : outcome === 'saved'
              ? `备份已生成，未分享出去（分享面板被取消）。`
              : `已导出全量快照：${db.tables.length} 张表、共 ${total} 条记录。`,
        );
      }
    } catch (e) {
      setSnapshotError(`导出失败：${reason(e)}`);
    } finally {
      setBusy(null);
    }
  }

  async function handleRestore(file: File) {
    setBusy('restore');
    setSnapshotError(null);
    setMessage(null);
    setRestored([]);
    try {
      const snapshot = readSnapshot(JSON.parse(await file.text()) as unknown);
      const local = db.tables.map((t) => t.name);
      const names = local.filter((n) => snapshot.tables[n] !== undefined);
      const foreign = Object.keys(snapshot.tables).filter((n) => !local.includes(n));
      const total = names.reduce((sum, n) => sum + (snapshot.tables[n]?.length ?? 0), 0);
      if (names.length === 0) throw new Error('快照里没有本机任何一张表的数据，已停止');

      const ok = window.confirm(
        [
          '用快照恢复会覆盖当前数据，且无法撤销：',
          `文件：${file.name}`,
          `导出时间：${snapshot.exportedAt ?? '未知'}　结构版本：${
            snapshot.schemaVersion === null ? '未知' : `v${snapshot.schemaVersion}`
          }`,
          `将清空并重写：${names.length} 张表、共 ${total} 条记录`,
          foreign.length > 0 ? `本机没有这些表，跳过：${foreign.join('、')}` : '快照中的表本机都存在',
          '',
          '确定要继续吗？',
        ].join('\n'),
      );
      if (!ok) {
        setMessage('已取消，本机数据未改动。');
        return;
      }

      const counts: RestoredTable[] = [];
      await writeAtomically(names as TableName[], async () => {
        for (const name of names) {
          const rows = snapshot.tables[name];
          if (!rows) continue;
          const table = db.table(name);
          await table.clear();
          if (rows.length > 0) await table.bulkPut(rows);
          counts.push({ name, count: rows.length });
        }
      });
      setRestored(counts);
      setMessage(
        `恢复完成：${counts.length} 张表、共 ${counts.reduce((sum, c) => sum + c.count, 0)} 条记录。` +
          '快照中没有的表仍保留本机原有数据。',
      );
    } catch (e) {
      setSnapshotError(`恢复失败，本机数据未改动（事务中途出错会自动回滚）：${reason(e)}`);
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="mx-auto max-w-3xl">
      <header className="mb-6">
        <p className="text-xs tracking-widest text-accent uppercase">设置 / 数据</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">数据与备份</h1>
      </header>

      <div className="rounded-xl border border-line p-5">
        <h2 className={sectionTitle}>浏览器存储</h2>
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

      <div className="mt-4 rounded-xl border border-line p-5">
        <h2 className={sectionTitle}>全量快照</h2>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          导出会把本机每张表的全部记录写进一个 JSON 文件；恢复则是覆盖式写入，先清表再灌回快照里的行。
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button type="button" className={btn.primary} onClick={() => void handleExport()} disabled={busy !== null}>
            {busy === 'export' ? '正在导出…' : '导出全量快照'}
          </button>
          <label className={`${btn.outline} cursor-pointer ${busy === 'restore' ? 'opacity-45' : ''}`}>
            {busy === 'restore' ? '正在恢复…' : '从快照恢复'}
            <input
              type="file"
              accept="application/json,.json,public.json"
              className="hidden"
              disabled={busy !== null}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleRestore(f);
                e.target.value = '';
              }}
            />
          </label>
        </div>

        {snapshotError ? <p className="mt-3 text-sm leading-relaxed text-bad">{snapshotError}</p> : null}

        {message ? <p className="mt-3 text-sm leading-relaxed text-ink">{message}</p> : null}

        {restored.length > 0 ? (
          <ul className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 text-xs">
            {restored.map((row) => (
              <li key={row.name} className="flex items-baseline justify-between gap-2">
                <span className="text-muted">{row.name}</span>
                <span className="tabular-nums text-ink">{row.count}</span>
              </li>
            ))}
          </ul>
        ) : null}

        <p className="mt-4 border-t border-line pt-3 text-xs leading-relaxed text-muted">
          注意：手动导出/导入用于换机与冷备份，<strong className="font-medium">不是同步</strong>。
          两端各自刷题再合并会产生冲突，阶段 4 再评估同步方案。
        </p>
      </div>
    </section>
  );
}
