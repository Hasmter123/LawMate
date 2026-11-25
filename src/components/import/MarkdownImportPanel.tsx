/**
 * Markdown 讲义导入面板。
 *
 * 强制两步：选 .md → 看到预检报告 → 确认后才写库。
 * 重复 id 跳过、不覆盖已有知识点；预检阶段只解析、不落库。
 */
import { useState } from 'react';

import { db } from '@/db/db';
import { parseMarkdown, type ImportMarkdownReport } from '@/useCases/importMarkdown';
import type { KnowledgePoint, KnowledgePointImport } from '@/schemas';
import { btn } from '@/components/ui';

type Stage = 'idle' | 'preview' | 'importing' | 'done';

export function MarkdownImportPanel({ onImported }: { onImported?: (summary: string) => void }) {
  const [stage, setStage] = useState<Stage>('idle');
  const [fileName, setFileName] = useState('');
  const [drafts, setDrafts] = useState<KnowledgePointImport[]>([]);
  const [report, setReport] = useState<ImportMarkdownReport | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  function reset() {
    setStage('idle');
    setFileName('');
    setDrafts([]);
    setReport(null);
    setMessage(null);
  }

  async function handleFile(file: File) {
    setMessage(null);
    try {
      const text = await file.text();
      const { drafts: d, report: r } = parseMarkdown(text);
      // 预检必须对库比一次：库里已有的 id 写入时会被跳过，等到点"确认导入"才告诉用户就晚了
      const existing = d.length > 0 ? await db.knowledgePoints.bulkGet(d.map((x) => x.id ?? '')) : [];
      const existCount = existing.filter((row) => row != null).length;
      setDrafts(d);
      setReport({
        ...r,
        dupCount: r.dupCount + existCount,
        newCount: Math.max(0, r.newCount - existCount),
      });
      setFileName(file.name);
      setStage('preview');
    } catch (e) {
      setStage('idle');
      setMessage(`读取失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async function handleImport() {
    if (drafts.length === 0) return;
    setStage('importing');
    try {
      const now = Date.now();
      const ids = drafts.map((d) => d.id ?? '');
      const existing = await db.knowledgePoints.bulkGet(ids);
      const existingIds = new Set(
        existing.filter((r): r is KnowledgePoint => r != null).map((r) => r.id),
      );
      const rows: KnowledgePoint[] = [];
      for (const d of drafts) {
        const id = d.id;
        if (!id || existingIds.has(id)) continue;
        rows.push({ ...d, id, createdAt: now, updatedAt: now });
      }
      if (rows.length > 0) await db.knowledgePoints.bulkPut(rows);
      const skipped = drafts.length - rows.length;
      const summary = `已导入 ${rows.length} 条知识点，跳过 ${skipped} 条重复`;
      setMessage(summary);
      setStage('done');
      onImported?.(summary);
    } catch (e) {
      setStage('preview');
      setMessage(`导入失败，数据库未改动：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  return (
    <div className="rounded-ctl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center gap-3">
        <label className={`${btn.outline} cursor-pointer`}>
          选择 Markdown 讲义
          <input
            type="file"
            accept=".md,text/markdown"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFile(f);
              e.target.value = '';
            }}
          />
        </label>
        <span className="text-xs text-muted">
          {fileName ? `已选：${fileName}` : '# 一级标题=科目，## 二级标题=知识点，列表项=构成要件'}
        </span>
      </div>

      {message ? <p className="mt-3 text-sm text-muted">{message}</p> : null}

      {report && stage !== 'idle' ? (
        <div className="mt-4 space-y-4">
          <div className="grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
            {[
              ['小节总数', report.total],
              ['可新增', report.newCount],
              ['重复跳过', report.dupCount],
              ['解析错误', report.errors.length],
            ].map(([label, value]) => (
              <div key={String(label)} className="rounded-ctl border border-line bg-surface-2 px-3 py-2">
                <p className="text-xs text-muted">{label}</p>
                <p className="text-lg tabular-nums text-ink">{value}</p>
              </div>
            ))}
          </div>

          {report.errors.length > 0 ? (
            <div className="rounded-ctl border border-bad/40 p-3">
              <p className="text-sm font-medium text-bad">以下小节无法导入</p>
              <ul className="mt-2 space-y-1 text-xs text-muted">
                {report.errors.map((e, i) => (
                  <li key={`${e.title}-${i}`}>
                    <span className="font-medium text-ink-2">{e.title || '(空标题)'}</span>：
                    {e.reason}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {drafts.length > 0 ? (
            <details className="rounded-ctl border border-line">
              <summary className="cursor-pointer px-3 py-2 text-sm text-ink-2">
                知识点草稿（{drafts.length} 条）
              </summary>
              <ul className="divide-y divide-line text-xs">
                {drafts.map((d) => (
                  <li key={d.id} className="px-3 py-2">
                    <span className="font-mono text-muted">{d.id}</span>
                    <p className="mt-0.5 text-ink">{d.title}</p>
                    {d.summary ? <p className="mt-0.5 text-muted">{d.summary}</p> : null}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}

          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={stage === 'importing' || drafts.length === 0}
              onClick={() => void handleImport()}
              className={btn.primary}
            >
              {stage === 'importing' ? '写入中…' : `确认导入（${drafts.length} 条）`}
            </button>
            <button type="button" onClick={reset} className={btn.quiet}>
              取消
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
