/**
 * 旧卡批量清洗抽屉（先干跑 Dry-run，再确认落库，保留 legacySnapshot 原文备份）：
 * 1. 仅扫描 `needsRefactor: true` 的存量旧卡；
 * 2. 单批最多勾选 5 张执行串行限流干跑，可随时暂停/取消；
 * 3. 并排对比「旧卡内容 vs 新生成原子卡预览」，确认无案情残留、无截断且法条准确后才允许勾选应用；
 * 4. 覆盖前自动在 `legacySnapshot` 保存旧版原文，支持在卡片库中一键回退单张卡片。
 */
import { useEffect, useRef, useState } from 'react';

import { Button, Card, EmptyState, Sheet } from '@/components/kit';
import {
  parseAtomicCardJson,
  type AtomicCardDraft,
} from '@/domain/atomicCard';
import type { Card as CardRow } from '@/schemas';
import {
  applyLegacyCardRefactor,
  dryRunRefactorLegacyCard,
} from '@/useCases/review';

export const MAX_DRY_RUN_BATCH = 5;

interface DryRunPreviewItem {
  card: CardRow;
  draft: AtomicCardDraft;
  approved: boolean;
}

export function LegacyRefactorSheet({
  open,
  legacyCards,
  onClose,
  onApplied,
}: {
  open: boolean;
  legacyCards: readonly CardRow[];
  onClose: () => void;
  onApplied?: (message: string) => void;
}) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [previews, setPreviews] = useState<DryRunPreviewItem[]>([]);
  const [running, setRunning] = useState(false);
  const [applying, setApplying] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  const [editingJsonId, setEditingJsonId] = useState<string | null>(null);
  const [jsonDraftText, setJsonDraftText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const cancelledRef = useRef(false);
  const wasOpenRef = useRef(false);

  // 仅在抽屉由关闭→打开时初始化预选（避免干跑/写入过程中 useLiveQuery 刷新重置预览态）
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setSelectedIds(legacyCards.slice(0, MAX_DRY_RUN_BATCH).map((c) => c.id));
      setPreviews([]);
      setEditingJsonId(null);
      setJsonDraftText('');
      setError(null);
      setNotice(null);
      cancelledRef.current = false;
    }
    wasOpenRef.current = open;
  }, [open, legacyCards]);

  function toggleSelect(id: string) {
    setError(null);
    setSelectedIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= MAX_DRY_RUN_BATCH) {
        setError(`单批抽样干跑最多选择 ${MAX_DRY_RUN_BATCH} 张旧卡，请先预览确认后再清洗下一批。`);
        return prev;
      }
      return [...prev, id];
    });
  }

  async function handleStartDryRun() {
    const targets = legacyCards.filter((c) => selectedIds.includes(c.id)).slice(0, MAX_DRY_RUN_BATCH);
    if (targets.length === 0) {
      setError('请至少勾选 1 张待清洗旧卡');
      return;
    }
    cancelledRef.current = false;
    setRunning(true);
    setError(null);
    setNotice(null);
    setPreviews([]);
    setProgress({ done: 0, total: targets.length });

    const nextPreviews: DryRunPreviewItem[] = [];
    try {
      for (let i = 0; i < targets.length; i += 1) {
        if (cancelledRef.current) {
          setNotice(`已暂停干跑（已完成 ${i}/${targets.length} 张预览）`);
          break;
        }
        const card = targets[i]!;
        const draft = await dryRunRefactorLegacyCard(card);
        nextPreviews.push({ card, draft, approved: true });
        setPreviews([...nextPreviews]);
        setProgress({ done: i + 1, total: targets.length });
      }
    } catch (e) {
      setError(`干跑生成预览失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setRunning(false);
    }
  }

  function handlePauseOrCancel() {
    cancelledRef.current = true;
  }

  function handleApplyJsonOverride(cardId: string) {
    setError(null);
    try {
      const parsed = parseAtomicCardJson(jsonDraftText);
      setPreviews((prev) =>
        prev.map((item) =>
          item.card.id === cardId ? { ...item, draft: parsed, approved: true } : item,
        ),
      );
      setEditingJsonId(null);
      setJsonDraftText('');
      setNotice('已用校验通过的 AI JSON 更新该卡预览（尚未落库，请确认后点击应用）');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleApplyApproved() {
    const targets = previews.filter((p) => p.approved);
    if (targets.length === 0) {
      setError('请至少勾选 1 张已审核的预览卡片');
      return;
    }
    setApplying(true);
    setError(null);
    try {
      let applied = 0;
      for (const item of targets) {
        await applyLegacyCardRefactor(item.card.id, item.draft);
        applied += 1;
      }
      const msg = `已重构 ${applied} 张旧卡（均已保留旧版原文备份，可在卡片库随时一键回退）`;
      onApplied?.(msg);
      onClose();
    } catch (e) {
      setError(`落库失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setApplying(false);
    }
  }

  const approvedCount = previews.filter((p) => p.approved).length;

  return (
    <Sheet
      open={open}
      onClose={() => {
        cancelledRef.current = true;
        onClose();
      }}
      title={`重构待清洗旧卡（${legacyCards.length} 张）`}
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          {running ? (
            <Button
              variant="ghost"
              onClick={handlePauseOrCancel}
              className="min-h-[48px] min-w-[48px] shrink-0 whitespace-nowrap"
            >
              暂停 / 取消
            </Button>
          ) : previews.length > 0 ? (
            <>
              <Button
                variant="ghost"
                disabled={applying}
                onClick={() => {
                  setPreviews([]);
                  setEditingJsonId(null);
                  setError(null);
                }}
                className="min-h-[48px] min-w-[48px] shrink-0 whitespace-nowrap"
              >
                重选抽样
              </Button>
              <Button
                disabled={applying || approvedCount === 0}
                onClick={() => void handleApplyApproved()}
                className="min-h-[48px] min-w-[48px] shrink-0 whitespace-nowrap"
              >
                {applying ? '写入中…' : `应用已勾选（${approvedCount} 张）`}
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="ghost"
                onClick={onClose}
                className="min-h-[48px] min-w-[48px] shrink-0 whitespace-nowrap"
              >
                关闭
              </Button>
              <Button
                disabled={selectedIds.length === 0 || legacyCards.length === 0}
                onClick={() => void handleStartDryRun()}
                className="min-h-[48px] min-w-[48px] shrink-0 whitespace-nowrap"
              >
                开始抽样干跑（{selectedIds.length} 张）
              </Button>
            </>
          )}
        </div>
      }
    >
      <div className="space-y-3">
        {notice ? (
          <p role="status" className="rounded-ctl border border-good/30 bg-good/10 px-3 py-2 text-xs text-good">
            {notice}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="rounded-ctl border border-bad/30 bg-bad-soft px-3 py-2 text-xs text-bad">
            {error}
          </p>
        ) : null}

        {legacyCards.length === 0 ? (
          <EmptyState
            icon="brain"
            title="没有待清洗的旧卡"
            body="当前卡片库中的记忆卡均已符合原子化或遮字自测规范。"
          />
        ) : previews.length === 0 && !running ? (
          /* 第一步：抽样选择（最多 5 张） */
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-ctl border border-line bg-surface-2/40 px-3 py-2 text-xs text-ink-2">
              <span>先抽样干跑预览（不写库），核对无误后再应用并保留旧版备份。</span>
              <span className="shrink-0 whitespace-nowrap font-medium text-accent tabular-nums">
                已选 {selectedIds.length} / {MAX_DRY_RUN_BATCH} 张
              </span>
            </div>
            <div className="space-y-2">
              {legacyCards.map((c) => {
                const checked = selectedIds.includes(c.id);
                return (
                  <label
                    key={c.id}
                    className={`flex min-h-[48px] cursor-pointer items-start gap-2.5 rounded-ctl border p-3 text-xs transition-colors ${
                      checked
                        ? 'border-accent/50 bg-accent-soft/30'
                        : 'border-line bg-card'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleSelect(c.id)}
                      className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="line-clamp-2 font-medium text-ink">{c.front}</p>
                      <p className="line-clamp-1 text-[11px] text-muted">{c.back}</p>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        ) : (
          /* 第二步：串行进度 + 并排对比预览 */
          <div className="space-y-3">
            {running ? (
              <p className="rounded-ctl border border-accent/30 bg-accent-soft/40 px-3 py-2 text-xs font-medium text-accent tabular-nums">
                正在串行干跑预览 {progress.done} / {progress.total} 张…（可随时点击下方「暂停 / 取消」）
              </p>
            ) : (
              <p className="rounded-ctl border border-line bg-surface-2/40 px-3 py-2 text-xs text-muted">
                请逐张核对「旧卡原文 vs 新原子卡预览」，确认无案情人物残留、无截断且法条准确后勾选应用。
              </p>
            )}

            {previews.map((item) => {
              const isEditingJson = editingJsonId === item.card.id;
              return (
                <Card key={item.card.id} className="space-y-2.5 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex min-h-[48px] cursor-pointer items-center gap-2 text-xs font-semibold text-ink">
                      <input
                        type="checkbox"
                        checked={item.approved}
                        onChange={(e) =>
                          setPreviews((prev) =>
                            prev.map((x) =>
                              x.card.id === item.card.id ? { ...x, approved: e.target.checked } : x,
                            ),
                          )
                        }
                        className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                      />
                      <span className="whitespace-nowrap">勾选应用此卡</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        if (isEditingJson) {
                          setEditingJsonId(null);
                          setJsonDraftText('');
                        } else {
                          setEditingJsonId(item.card.id);
                          setJsonDraftText(JSON.stringify(item.draft, null, 2));
                        }
                      }}
                      className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-ctl border border-line bg-surface px-2.5 text-[11.5px] font-medium text-accent hover:border-accent/50"
                    >
                      {isEditingJson ? '收起 JSON' : '粘贴/编辑 JSON'}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div className="space-y-1 rounded-ctl border border-line bg-surface-2/35 p-2.5">
                      <p className="text-[11px] font-semibold text-muted">旧卡原文（将备份留存）</p>
                      <div className="max-h-36 overflow-y-auto text-[12px] leading-relaxed whitespace-pre-wrap text-ink-2">
                        <p className="font-medium text-ink">{item.card.front}</p>
                        {item.card.back ? <p className="mt-1.5 text-muted">{item.card.back}</p> : null}
                      </div>
                    </div>

                    <div className="space-y-1.5 rounded-ctl border border-accent/35 bg-card p-2.5">
                      <p className="text-[11px] font-semibold text-accent">新原子卡预览</p>
                      <p className="text-[12.5px] font-semibold text-ink">{item.draft.frontTitle}</p>
                      <p className="text-[12px] leading-relaxed whitespace-pre-wrap text-ink-2">
                        {item.draft.backRule}
                      </p>
                      <p className="rounded bg-warn-soft/70 px-2 py-1 text-[11px] text-ink-2">
                        <strong className="text-warn">踩坑：</strong>
                        {item.draft.pitfallNote}
                      </p>
                      <p className="text-[11px] text-muted">
                        <strong>法条依据：</strong>
                        {item.draft.lawRef}
                      </p>
                    </div>
                  </div>

                  {isEditingJson ? (
                    <div className="space-y-2 border-t border-line pt-2">
                      <textarea
                        rows={5}
                        value={jsonDraftText}
                        onChange={(e) => setJsonDraftText(e.target.value)}
                        aria-label="粘贴 AI 返回 JSON"
                        className="w-full rounded-ctl border border-line-strong bg-surface p-2 font-mono text-[11.5px] text-ink"
                      />
                      <div className="flex justify-end gap-2">
                        <Button
                          variant="ghost"
                          onClick={() => {
                            setEditingJsonId(null);
                            setJsonDraftText('');
                          }}
                          className="min-h-[48px] min-w-[48px] shrink-0 whitespace-nowrap"
                        >
                          取消
                        </Button>
                        <Button
                          onClick={() => handleApplyJsonOverride(item.card.id)}
                          className="min-h-[48px] min-w-[48px] shrink-0 whitespace-nowrap"
                        >
                          校验并替换预览
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </Sheet>
  );
}
