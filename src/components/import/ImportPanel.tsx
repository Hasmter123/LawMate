/**
 * 题库导入面板。
 *
 * 交互强制分成两步：选文件 → 看到预检报告 → 才允许写库。
 * 不允许"选完文件直接导入"，因为导入是成批改数据的操作，必须给人一次否决的机会。
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';

import { Badge } from '@/components/Badge';
import { AuditQueueSheet } from '@/components/import/AuditQueueSheet';
import { AuditReportCard } from '@/components/import/AuditReportCard';
import { QuestionBankManager } from '@/components/import/QuestionBankManager';
import { db } from '@/db/db';
import {
  deleteQuestionBankCascade,
  deriveBankCategory,
  deriveBankName,
  findQuestionBankByName,
  listQuestionBanksWithStats,
  type QuestionBankSummary,
} from '@/db/repos/questionBanks';
import {
  getHiddenBuiltInFiles,
  hideBuiltInFile,
  restoreAllBuiltInFiles,
} from '@/domain/hiddenBuiltInBanks';
import {
  focusPracticeScopeOnLatest,
  reconcilePracticeScope,
} from '@/domain/practiceScope';
import {
  importBank,
  loadExistingIndex,
  preflight,
  type ConflictPolicy,
  type PreflightReport,
} from '@/importers/questionBank';
import {
  importStandardPack,
  preflightStandardPack,
  type StandardPackPreflightReport,
} from '@/importers/standardPack';
import { STANDARD_PACK_SPEC, type QuestionBankRecord } from '@/schemas';
import { upsertCardsFromStandardPack } from '@/useCases/review';

type Stage = 'idle' | 'preview' | 'importing' | 'done';

interface BuiltInFile {
  file: string;
  title: string;
  subject: string;
  count: number;
  kind: string;
  note: string;
}

interface Manifest {
  version: number;
  files: BuiltInFile[];
}

export function ImportPanel({ onImported }: { onImported?: (summary: string) => void }) {
  const [stage, setStage] = useState<Stage>('idle');
  const [fileName, setFileName] = useState('');
  const [raw, setRaw] = useState<unknown>(null);
  const [policy, setPolicy] = useState<ConflictPolicy>('skip');
  const [report, setReport] = useState<PreflightReport | null>(null);
  const [standardReport, setStandardReport] = useState<StandardPackPreflightReport | null>(null);
  const [importedPackId, setImportedPackId] = useState<string | null>(null);
  const [derivingPackCards, setDerivingPackCards] = useState(false);
  const [auditQueueOpen, setAuditQueueOpen] = useState(false);
  const [bankNameInput, setBankNameInput] = useState('');
  const [bankCategoryInput, setBankCategoryInput] = useState('');
  const [duplicateBankConflict, setDuplicateBankConflict] = useState<QuestionBankRecord | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [fetching, setFetching] = useState(false);
  /** 粘贴导入：手机上从聊天软件/笔记里复制一段 JSON 直接贴进来，比导文件快 */
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [managerOpen, setManagerOpen] = useState(false);
  const [hiddenBuiltIns, setHiddenBuiltIns] = useState<string[]>(() => getHiddenBuiltInFiles());
  const [pendingDeleteBuiltIn, setPendingDeleteBuiltIn] = useState<{
    entry: BuiltInFile;
    matchedLocalBank: QuestionBankSummary | null;
  } | null>(null);
  const [alsoDeleteLocal, setAlsoDeleteLocal] = useState(true);
  const [deletingBuiltIn, setDeletingBuiltIn] = useState(false);

  const openAuditCount = useLiveQuery(
    async () => {
      const rows = await db.audit_queue.toArray();
      return rows.filter((r) => r.status === 'open' || r.status === 'ai_queued').length;
    },
    [],
    0,
  );

  // 内置题库清单：由 vite 插件把 seed/ 目录挂到 /seed 下（手机没法选电脑上的文件）
  useEffect(() => {
    let cancelled = false;
    fetch('/seed/manifest.json')
      .then((r) => (r.ok ? (r.json() as Promise<Manifest>) : null))
      .then((m) => {
        if (!cancelled) setManifest(m);
      })
      .catch(() => {
        if (!cancelled) setManifest(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  /** 统一入口：文件与内置题库都走这里，预检逻辑只有一份；自动识别标准包 vs 题库 JSON。 */
  async function previewJson(rawInput: unknown, name: string) {
    setMessage(null);
    setReport(null);
    setStandardReport(null);
    setImportedPackId(null);
    setDuplicateBankConflict(null);
    setFileName(name);
    setRaw(rawInput);

    const maybeSpec =
      rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput)
        ? (rawInput as { spec?: unknown }).spec
        : undefined;

    if (maybeSpec === STANDARD_PACK_SPEC) {
      const [statuteIds, standardIds] = await Promise.all([
        db.statutes.toCollection().primaryKeys(),
        db.knowledge_standards.toCollection().primaryKeys(),
      ]);
      const nextStdReport = preflightStandardPack(rawInput, {
        existingStatuteIds: new Set(statuteIds.map(String)),
        existingStandardIds: new Set(standardIds.map(String)),
      });
      setStandardReport(nextStdReport);
      setStage('preview');
      return;
    }

    const [existing, standards, lawVersions, existingSourcesList, existingQs] = await Promise.all([
      loadExistingIndex(),
      db.knowledge_standards.toArray(),
      db.lawVersions.toArray(),
      db.sources.toArray(),
      db.questions.toArray(),
    ]);
    const nextReport = preflight(rawInput, existing, {
      policy,
      standards,
      lawVersions,
      existingSources: new Map(existingSourcesList.map((s) => [s.id, s])),
      existingQuestions: existingQs.map((q) => ({
        id: q.id,
        subjectId: q.subjectId,
        stem: q.stem,
        contentHash: q.contentHash,
      })),
    });
    setReport(nextReport);
    setBankNameInput(deriveBankName(name, nextReport.title));
    const writableRows = nextReport.items
      .map((item) => item.row)
      .filter((row): row is NonNullable<typeof row> => row !== undefined);
    setBankCategoryInput(writableRows.length > 0 ? deriveBankCategory(writableRows) : '综合');
    setStage('preview');
  }

  async function handleImportStandardPack() {
    if (!standardReport || !standardReport.ok) return;
    setStage('importing');
    try {
      const res = await importStandardPack(standardReport);
      setImportedPackId(res.packId);
      setStage('done');
      const summary = `已导入知识标准包「${standardReport.meta?.title ?? res.packId}」（新增 ${res.created} / 更新 ${res.updated} 张）`;
      setMessage(summary);
      onImported?.(summary);
    } catch (e) {
      setStage('preview');
      setMessage(`标准包导入失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async function handleDerivePackCards() {
    if (!importedPackId || derivingPackCards) return;
    setDerivingPackCards(true);
    try {
      const res = await upsertCardsFromStandardPack(importedPackId);
      setMessage(
        `已从标准包派生 SM-2 记忆卡：新增 ${res.created} 张，刷新 ${res.updated} 张（既有复习进度保持不变）`,
      );
    } finally {
      setDerivingPackCards(false);
    }
  }

  async function handleBuiltIn(entry: BuiltInFile) {
    setFetching(true);
    try {
      const res = await fetch(`/seed/${entry.file}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const raw: unknown = await res.json();
      await previewJson(raw, entry.file);
    } catch (e) {
      setMessage(`读取内置题库失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setFetching(false);
    }
  }

  async function handleRequestDeleteBuiltIn(entry: BuiltInFile) {
    const localBanks = await listQuestionBanksWithStats();
    const expectedName = deriveBankName(entry.file, entry.title);
    const matched =
      localBanks.find((b) => b.name === expectedName || b.name === entry.title) ?? null;
    setAlsoDeleteLocal(Boolean(matched));
    setPendingDeleteBuiltIn({ entry, matchedLocalBank: matched });
  }

  async function handleConfirmDeleteBuiltIn() {
    if (!pendingDeleteBuiltIn) return;
    setDeletingBuiltIn(true);
    try {
      const { entry, matchedLocalBank } = pendingDeleteBuiltIn;
      const nextHidden = hideBuiltInFile(entry.file);
      setHiddenBuiltIns(nextHidden);
      let extra = '';
      if (matchedLocalBank && alsoDeleteLocal) {
        const res = await deleteQuestionBankCascade(matchedLocalBank.id, 'unlink');
        const remaining = await listQuestionBanksWithStats();
        reconcilePracticeScope(
          remaining.map((b) => b.id),
          matchedLocalBank.id,
        );
        extra = `，并同步清理本地已导入的 ${res.deletedQuestions} 题`;
      }
      setPendingDeleteBuiltIn(null);
      setMessage(`已移除内置题库「${entry.title}」${extra}。`);
    } catch (e) {
      setMessage(`移除内置题库失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setDeletingBuiltIn(false);
    }
  }

  function handleRestoreBuiltIns() {
    setHiddenBuiltIns(restoreAllBuiltInFiles());
    setPendingDeleteBuiltIn(null);
    setMessage('已恢复全部隐藏的内置题库。');
  }

  async function handlePaste() {
    const text = pasteText.trim();
    if (!text) return;
    try {
      await previewJson(JSON.parse(text), '粘贴的 JSON');
      setPasteOpen(false);
      setPasteText('');
    } catch (e) {
      setStage('idle');
      setMessage(`不是合法 JSON：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async function handleFile(file: File) {
    try {
      const text = await file.text();
      await previewJson(JSON.parse(text), file.name);
    } catch (e) {
      setStage('idle');
      setMessage(`读取失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async function handlePolicy(next: ConflictPolicy) {
    setPolicy(next);
    if (raw !== null) {
      const existing = await loadExistingIndex();
      setReport(preflight(raw, existing, { policy: next }));
    }
  }

  async function executeImport(allowDuplicateName: boolean) {
    if (raw === null) return;
    const effectiveName = bankNameInput.trim() || deriveBankName(fileName, report?.title ?? '');
    if (!allowDuplicateName) {
      const conflict = await findQuestionBankByName(effectiveName);
      if (conflict) {
        setDuplicateBankConflict(conflict);
        return;
      }
    }
    setDuplicateBankConflict(null);
    setStage('importing');
    try {
      const { report: r, bankId, bankName, writtenCount } = await importBank(raw, {
        policy,
        fileName,
        bankName: effectiveName,
        category: bankCategoryInput.trim() || '综合',
      });
      setReport(r);
      setStage('done');
      if (bankId && writtenCount > 0) {
        focusPracticeScopeOnLatest();
      }
      const summary =
        bankId && writtenCount > 0
          ? `已导入「${bankName ?? effectiveName}」共 ${writtenCount} 题，可直接开练`
          : '没有写入任何题目（全部重复或被跳过）。';
      setMessage(summary);
      // 导入完成后由调用方收起面板并显示摘要——面板本身留着，重开时还能看到上次结果
      onImported?.(summary);
    } catch (e) {
      setStage('preview');
      setMessage(`导入失败，数据库未改动：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async function handleImport() {
    await executeImport(false);
  }

  return (
    <div className="rounded-xl border border-line p-4">
      <div className="flex flex-wrap items-center gap-2.5">
        <label className="inline-flex min-h-[48px] min-w-[48px] shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-lg border border-line bg-card px-3.5 text-sm font-medium text-ink hover:bg-surface-2">
          选择题库 JSON
          <input
            type="file"
            accept="application/json,.json,public.json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFile(f);
              e.target.value = '';
            }}
          />
        </label>
        <button
          type="button"
          onClick={() => setPasteOpen((v) => !v)}
          aria-expanded={pasteOpen}
          className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-lg border border-line bg-card px-3.5 text-sm font-medium text-ink hover:bg-surface-2"
        >
          粘贴 JSON
        </button>
        <button
          type="button"
          onClick={() => setManagerOpen(true)}
          className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-lg border border-accent/40 bg-accent-soft px-3.5 text-sm font-medium text-accent hover:border-accent"
        >
          管理本地题库
        </button>
        <button
          type="button"
          onClick={() => setAuditQueueOpen(true)}
          className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-line bg-card px-3.5 text-sm font-medium text-ink hover:bg-surface-2"
        >
          <span>异常待审</span>
          {openAuditCount > 0 ? (
            <span className="inline-flex min-w-[20px] items-center justify-center rounded-full bg-bad px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white tabular-nums">
              {openAuditCount}
            </span>
          ) : null}
        </button>
        {fileName ? <span className="text-xs text-muted">已选：{fileName}</span> : null}
      </div>

      {pasteOpen ? (
        <div className="mt-3 space-y-2">
          <textarea
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            rows={6}
            spellCheck={false}
            placeholder='把题库 JSON 整段贴进来，例如 {"app":"lawmate","questions":[…]}'
            className="w-full rounded-lg border border-line-strong bg-card px-3 py-2 font-mono text-[12px] leading-relaxed"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setPasteOpen(false);
                setPasteText('');
              }}
              className="rounded-lg px-3 py-1.5 text-[12.5px] text-muted"
            >
              取消
            </button>
            <button
              type="button"
              disabled={!pasteText.trim()}
              onClick={() => void handlePaste()}
              className="rounded-lg bg-accent px-3 py-1.5 text-[12.5px] font-medium text-on-accent disabled:opacity-50"
            >
              解析并预检
            </button>
          </div>
        </div>
      ) : null}

      {manifest && manifest.files.length > 0 ? (() => {
        const visibleBuiltIns = manifest.files.filter((f) => !hiddenBuiltIns.includes(f.file));
        const hiddenCount = manifest.files.length - visibleBuiltIns.length;
        return (
          <div className="mt-3 rounded-lg border border-line bg-surface-2/40 p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium">内置题库</p>
              {hiddenCount > 0 ? (
                <button
                  type="button"
                  onClick={handleRestoreBuiltIns}
                  className="text-[11px] font-medium text-accent hover:underline"
                >
                  恢复已删内置题库（{hiddenCount}）
                </button>
              ) : null}
            </div>

            {pendingDeleteBuiltIn ? (
              <div className="mt-2 space-y-2 rounded-lg border border-bad/40 bg-bad-soft/40 p-2.5 text-xs">
                <p className="font-medium text-bad">
                  确认从内置题库列表删除「{pendingDeleteBuiltIn.entry.title}」？
                </p>
                {pendingDeleteBuiltIn.matchedLocalBank ? (
                  <label className="flex cursor-pointer items-start gap-2 text-ink-2">
                    <input
                      type="checkbox"
                      checked={alsoDeleteLocal}
                      onChange={(e) => setAlsoDeleteLocal(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      同步删除本地已导入的「{pendingDeleteBuiltIn.matchedLocalBank.name}」（
                      {pendingDeleteBuiltIn.matchedLocalBank.actualCount} 题；记忆卡将保留并解除关联）
                    </span>
                  </label>
                ) : null}
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={deletingBuiltIn}
                    onClick={() => setPendingDeleteBuiltIn(null)}
                    className="rounded px-2 py-1 text-muted hover:text-ink"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={deletingBuiltIn}
                    onClick={() => void handleConfirmDeleteBuiltIn()}
                    className="rounded bg-bad px-2.5 py-1 font-medium text-white disabled:opacity-50"
                  >
                    {deletingBuiltIn ? '删除中…' : '确认删除'}
                  </button>
                </div>
              </div>
            ) : null}

            {visibleBuiltIns.length === 0 ? (
              <p className="mt-2 text-[11.5px] text-muted">
                内置题库已全部清空，可点右上角「恢复已删内置题库」找回。
              </p>
            ) : (
              <ul className="mt-2 space-y-1.5">
                {visibleBuiltIns.map((f) => (
                  <li key={f.file} className="flex flex-wrap items-center gap-2 text-xs">
                    <Badge tone={f.kind === '真题' ? 'accent' : 'warn'}>{f.kind}</Badge>
                    <span className="flex-1">{f.title}</span>
                    <span className="text-muted">{f.count} 题</span>
                    <button
                      type="button"
                      disabled={fetching || deletingBuiltIn}
                      onClick={() => void handleBuiltIn(f)}
                      className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded border border-line bg-card px-3 text-xs font-medium text-ink hover:bg-surface disabled:opacity-40"
                    >
                      导入
                    </button>
                    <button
                      type="button"
                      disabled={fetching || deletingBuiltIn}
                      onClick={() => void handleRequestDeleteBuiltIn(f)}
                      className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded border border-bad/30 px-3 text-xs font-medium text-bad hover:bg-bad-soft disabled:opacity-40"
                    >
                      删除
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-2 text-[11px] text-muted">
              先出预检报告，确认后才写库；不需要的内置题库可直接点右侧「删除」。
            </p>
          </div>
        );
      })() : null}

      {message ? <p className="mt-3 text-sm text-muted">{message}</p> : null}

      {standardReport && stage !== 'idle' ? (
        <div className="mt-4 space-y-3 rounded-xl border border-line bg-surface-2/30 p-3.5" data-testid="standard-pack-preview">
          {!standardReport.ok ? (
            <div className="rounded-lg border border-bad/40 bg-card p-3">
              <p className="text-sm font-medium text-bad">标准包校验未通过，未写入任何数据</p>
              <ul className="mt-2 space-y-1 text-xs text-muted">
                {standardReport.issues.slice(0, 10).map((i) => (
                  <li key={`${i.path}-${i.message}`}>
                    <code className="font-mono">{i.path}</code>：{i.message}
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="accent">知识标准包</Badge>
                <span className="text-[15px] font-semibold text-ink">
                  {standardReport.meta?.title}
                </span>
                {standardReport.meta?.synthetic ? (
                  <Badge tone="warn">测试合成包</Badge>
                ) : null}
              </div>
              <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                {[
                  ['标准卡', standardReport.stats.valid],
                  ['含学说争议', standardReport.stats.withDisputes],
                  ['闪卡种子', standardReport.stats.withFlashcardSeed],
                  ['遮字种子', standardReport.stats.withClozeSeed],
                ].map(([label, val]) => (
                  <div key={String(label)} className="rounded border border-line bg-card px-3 py-2">
                    <p className="text-xs text-muted">{label}</p>
                    <p className="text-lg tabular-nums">{val}</p>
                  </div>
                ))}
              </div>
              {standardReport.missingStatuteIds.length > 0 ? (
                <p className="text-xs text-warn">
                  提示：{standardReport.missingStatuteIds.length} 条关联法条尚未载入本地法典（可前往「法典」页补齐，不阻断导入）。
                </p>
              ) : null}
              {standardReport.warnings.length > 0 ? (
                <div className="rounded-lg border border-warn/40 bg-warn-soft/40 p-2.5 text-xs text-ink-2">
                  {standardReport.warnings.slice(0, 5).map((w) => (
                    <p key={w}>{w}</p>
                  ))}
                </div>
              ) : null}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={stage === 'importing'}
                  onClick={() => void handleImportStandardPack()}
                  className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-lg bg-accent px-4 text-sm font-medium text-on-accent disabled:opacity-40"
                >
                  {stage === 'importing' ? '写入中…' : `确认导入标准包（${standardReport.stats.valid} 张）`}
                </button>
                {importedPackId ? (
                  <button
                    type="button"
                    disabled={derivingPackCards}
                    onClick={() => void handleDerivePackCards()}
                    className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-lg border border-accent/40 bg-accent-soft px-4 text-sm font-medium text-accent disabled:opacity-40"
                  >
                    {derivingPackCards ? '派生中…' : '生成 / 刷新 SM-2 记忆卡'}
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => {
                    setStage('idle');
                    setStandardReport(null);
                    setImportedPackId(null);
                    setRaw(null);
                  }}
                  className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-lg px-3.5 text-sm text-muted hover:text-ink"
                >
                  关闭
                </button>
              </div>
            </>
          )}
        </div>
      ) : null}

      {report && stage !== 'idle' ? (
        <div className="mt-4 space-y-4">
          {!report.ok ? (
            <div className="rounded-lg border border-bad/40 p-3">
              <p className="text-sm font-medium text-bad">文件校验未通过，未写入任何数据</p>
              <ul className="mt-2 space-y-1 text-xs text-muted">
                {report.issues.slice(0, 10).map((i) => (
                  <li key={`${i.path}-${i.message}`}>
                    <code className="font-mono">{i.path || '(根)'}</code>：{i.message}
                  </li>
                ))}
              </ul>
              {report.issues.length > 10 ? (
                <p className="mt-1 text-xs text-muted">…共 {report.issues.length} 条问题</p>
              ) : null}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
                {[
                  ['题目总数', report.tally.total],
                  ['将新增', report.tally.create],
                  ['将更新', report.tally.update],
                  ['重复跳过', report.tally.duplicate + report.tally.conflictSkipped],
                  ['格式错误', report.tally.invalid],
                  ['无来源', report.tally.unsourced],
                  ['争议题', report.tally.disputed],
                  ['旧法待核', report.tally.legacyLaw],
                  ['来源', report.sourceCount],
                ].map(([label, value]) => (
                  <div key={String(label)} className="rounded border border-line px-3 py-2">
                    <p className="text-xs text-muted">{label}</p>
                    <p className="text-lg tabular-nums">{value}</p>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3 text-sm">
                <span className="text-muted">id 冲突处理：</span>
                {(
                  [
                    ['skip', '跳过（最安全）'],
                    ['overwrite', '覆盖旧题'],
                    ['keep-both', '两份都留'],
                  ] as const
                ).map(([value, label]) => (
                  <label key={value} className="flex items-center gap-1.5">
                    <input
                      type="radio"
                      name="conflict-policy"
                      checked={policy === value}
                      onChange={() => void handlePolicy(value)}
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>

              <AuditReportCard
                summary={report.auditSummary}
                findings={report.auditFindings}
                lawCoverageNote={report.lawCoverageNote}
              />

              {report.legacyLawWarnings.length > 0 ? (
                <div className="rounded-lg border border-warn/40 bg-warn-soft p-3 text-xs">
                  <p className="font-medium text-warn">
                    旧法时效提示：共 {report.legacyLawWarnings.length} 题疑似提及已废止旧法（非阻断提示，仍可导入）
                  </p>
                  <ul className="mt-1.5 space-y-1 text-muted">
                    {report.legacyLawWarnings.slice(0, 20).map((w) => (
                      <li key={`${w.index}-${w.id}`}>
                        <span className="font-mono text-ink">
                          #{w.index + 1}（{w.id}）
                        </span>
                        ：命中「{w.keywords.join('、')}」
                      </li>
                    ))}
                  </ul>
                  {report.legacyLawWarnings.length > 20 ? (
                    <p className="mt-1 text-muted">
                      …共 {report.legacyLawWarnings.length} 题命中旧法关键词
                    </p>
                  ) : null}
                </div>
              ) : null}

              {report.danglingSourceRefs.length > 0 ? (
                <p className="text-xs text-muted">
                  引用了 {report.danglingSourceRefs.length} 个文件外来源（可能是库里已有的，导入时不校验）。
                </p>
              ) : null}

              <details className="rounded-lg border border-line">
                <summary className="cursor-pointer px-3 py-2 text-sm">
                  逐题明细（前 30 条）
                </summary>
                <ul className="divide-y divide-line text-xs">
                  {report.items.slice(0, 30).map((item) => (
                    <li key={`${item.index}-${item.id}`} className="flex gap-2 px-3 py-2">
                      <span className="w-8 shrink-0 font-mono text-muted">#{item.index + 1}</span>
                      <Badge
                        tone={
                          item.action === 'invalid'
                            ? 'bad'
                            : item.action === 'create'
                              ? 'good'
                              : item.action === 'update'
                                ? 'accent'
                                : 'neutral'
                        }
                      >
                        {item.action}
                      </Badge>
                      <span className="flex-1">
                        <span className="font-mono text-muted">{item.id || '(无 id)'}</span>
                        {item.legacyLaws.length > 0 ? (
                          <span className="ml-1.5">
                            <Badge tone="warn">旧法待核</Badge>
                          </span>
                        ) : null}
                        {item.reasons.length > 0 ? ` — ${item.reasons.join('；')}` : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>

              {/* 题库登记信息（名称 + 可选科目标签） */}
              <div className="space-y-2.5 rounded-lg border border-line bg-surface-2/40 p-3">
                <p className="text-xs font-semibold text-ink">题库登记信息</p>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <label className="space-y-1 sm:col-span-2">
                    <span className="block text-[11.5px] text-muted">题库名称（默认取文件名，可修改）</span>
                    <input
                      type="text"
                      value={bankNameInput}
                      onChange={(e) => {
                        setBankNameInput(e.target.value);
                        setDuplicateBankConflict(null);
                      }}
                      placeholder="例如：民法高频真题"
                      aria-label="导入题库名称"
                      className="min-h-[48px] w-full rounded-ctl border border-line-strong bg-card px-3 text-[13.5px] text-ink focus:border-accent focus:outline-none"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-[11.5px] text-muted">科目标签（可选）</span>
                    <input
                      type="text"
                      value={bankCategoryInput}
                      onChange={(e) => setBankCategoryInput(e.target.value)}
                      placeholder="综合 / 民法 / 刑法"
                      aria-label="导入题库科目标签"
                      className="min-h-[48px] w-full rounded-ctl border border-line-strong bg-card px-3 text-[13.5px] text-ink focus:border-accent focus:outline-none"
                    />
                  </label>
                </div>
              </div>

              {duplicateBankConflict ? (
                <div
                  role="alert"
                  className="space-y-2.5 rounded-lg border border-warn/45 bg-warn-soft/50 p-3 text-xs"
                >
                  <p className="font-semibold text-ink">
                    本地已存在同名题库「{duplicateBankConflict.name}」
                  </p>
                  <p className="leading-relaxed text-ink-2">
                    为防止误覆盖旧题库，默认不会静默覆盖。你可以修改新名称，或作为独立副本导入（系统会分配新的题库 ID）。
                  </p>
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      disabled={stage === 'importing'}
                      onClick={() => {
                        setBankNameInput(`${duplicateBankConflict.name}（副本）`);
                        setDuplicateBankConflict(null);
                      }}
                      className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-ctl border border-line-strong bg-card px-3 text-xs font-medium text-ink hover:bg-surface-2"
                    >
                      改为「{duplicateBankConflict.name}（副本）」
                    </button>
                    <button
                      type="button"
                      disabled={stage === 'importing'}
                      onClick={() => void executeImport(true)}
                      className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-ctl bg-accent px-3.5 text-xs font-semibold text-on-accent disabled:opacity-40"
                    >
                      作为独立副本导入
                    </button>
                    <button
                      type="button"
                      disabled={stage === 'importing'}
                      onClick={() => setDuplicateBankConflict(null)}
                      className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-ctl px-3 text-xs text-muted hover:text-ink"
                    >
                      取消
                    </button>
                  </div>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={stage === 'importing' || report.tally.create + report.tally.update === 0}
                  onClick={() => void handleImport()}
                  className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-lg bg-accent px-4 text-sm font-medium text-on-accent disabled:opacity-40"
                >
                  {stage === 'importing' ? '写入中…' : `确认导入（${report.tally.create + report.tally.update} 题）`}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStage('idle');
                    setReport(null);
                    setRaw(null);
                    setDuplicateBankConflict(null);
                  }}
                  className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-lg px-3.5 text-sm text-muted hover:text-ink"
                >
                  取消
                </button>
              </div>
            </>
          )}
        </div>
      ) : null}
      <QuestionBankManager
        open={managerOpen}
        onClose={() => setManagerOpen(false)}
        onChanged={(msg) => setMessage(msg)}
      />
      <AuditQueueSheet
        open={auditQueueOpen}
        onClose={() => setAuditQueueOpen(false)}
      />
    </div>
  );
}
