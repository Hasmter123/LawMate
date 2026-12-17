/**
 * 管理本地题库抽屉（Sheet）：
 * - 按 importedAt 倒序展示所有已导入题库（含 legacy_default 历史迁移库，标签区分「历史迁移」与「最近导入」）；
 * - 展示题库名称、导入日期、题量、已刷进度、科目标签；
 * - 支持单个题库重命名（非空校验）；
 * - 支持二次确认级联删除，并在存在关联 SM-2 记忆卡时提供默认不勾选的复选框选择是否同步清理。
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';

import { Button, Card, EmptyState, Sheet, SubjectPill } from '@/components/kit';
import {
  deleteQuestionBankCascade,
  listQuestionBanksWithStats,
  renameQuestionBank,
  type QuestionBankSummary,
} from '@/db/repos/questionBanks';
import { reconcilePracticeScope } from '@/domain/practiceScope';
import { formatDateTime } from '@/lib/format';
import { LEGACY_DEFAULT_BANK_ID } from '@/schemas';

export function QuestionBankManager({
  open,
  onClose,
  onChanged,
}: {
  open: boolean;
  onClose: () => void;
  onChanged?: (message: string) => void;
}) {
  const banks = useLiveQuery(
    () => (open ? listQuestionBanksWithStats() : Promise.resolve([] as QuestionBankSummary[])),
    [open],
    [] as QuestionBankSummary[],
  );

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [deletingBank, setDeletingBank] = useState<QuestionBankSummary | null>(null);
  /** 默认不勾选：保留关联记忆卡并解除原题关联，避免误删已积累的 SM-2 进度。 */
  const [deleteLinkedCards, setDeleteLinkedCards] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleSaveRename(bankId: string) {
    const trimmed = renameDraft.trim();
    if (!trimmed) {
      setError('题库名称不能为空');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await renameQuestionBank(bankId, trimmed);
      setRenamingId(null);
      setRenameDraft('');
      const msg = `已重命名为「${trimmed}」`;
      setNotice(msg);
      onChanged?.(msg);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deletingBank) return;
    setBusy(true);
    setError(null);
    try {
      const policy = deleteLinkedCards ? 'delete' : 'unlink';
      const res = await deleteQuestionBankCascade(deletingBank.id, policy);
      const remaining = await listQuestionBanksWithStats();
      reconcilePracticeScope(
        remaining.map((b) => b.id),
        deletingBank.id,
      );
      const cardTip =
        res.affectedCards > 0
          ? res.cardPolicy === 'delete'
            ? `，已同步删除 ${res.affectedCards} 张关联记忆卡`
            : `，已保留 ${res.affectedCards} 张记忆卡并解除原题关联`
          : '';
      const msg = `已删除「${deletingBank.name}」（共移除 ${res.deletedQuestions} 题${cardTip}）`;
      setDeletingBank(null);
      setDeleteLinkedCards(false);
      setNotice(msg);
      onChanged?.(msg);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      open={open}
      onClose={() => {
        setRenamingId(null);
        setDeletingBank(null);
        setDeleteLinkedCards(false);
        setError(null);
        onClose();
      }}
      title="管理本地题库"
      footer={
        <div className="flex justify-end">
          <Button
            variant="ghost"
            onClick={onClose}
            className="min-h-[48px] min-w-[48px] shrink-0 whitespace-nowrap"
          >
            关闭
          </Button>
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

        {deletingBank ? (
          <Card className="space-y-3 border-bad/40 bg-bad-soft/40 p-4">
            <p className="text-[13.5px] font-semibold text-bad">
              确认删除题库「{deletingBank.name}」？
            </p>
            <p className="text-xs leading-relaxed text-ink-2">
              将同步删除该题库下的 <strong className="tabular-nums">{deletingBank.actualCount}</strong>{' '}
              道本地题目与对应错题记录，操作无法撤销。
            </p>

            {deletingBank.linkedCardCount > 0 ? (
              <label className="flex min-h-[48px] cursor-pointer items-center gap-2.5 rounded-ctl border border-line bg-surface px-3 py-2.5 text-xs text-ink">
                <input
                  type="checkbox"
                  checked={deleteLinkedCards}
                  onChange={(e) => setDeleteLinkedCards(e.target.checked)}
                  className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                />
                <span className="leading-relaxed">
                  同时删除关联的 <strong className="tabular-nums">{deletingBank.linkedCardCount}</strong>{' '}
                  张记忆卡（不勾选则保留卡片并解除原题关联）
                </span>
              </label>
            ) : null}

            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setDeletingBank(null);
                  setDeleteLinkedCards(false);
                }}
                className="min-h-[48px] min-w-[48px] shrink-0 whitespace-nowrap"
              >
                取消
              </Button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConfirmDelete()}
                className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-ctl bg-bad px-4 text-xs font-semibold text-white disabled:opacity-50"
              >
                {busy ? '删除中…' : '确认级联删除'}
              </button>
            </div>
          </Card>
        ) : null}

        {banks.length === 0 ? (
          <EmptyState
            icon="layers"
            title="暂无本地题库"
            body="导入 JSON 题库后会自动按导入批次登记在这里，支持重命名、按库刷题与级联删除。"
          />
        ) : (
          <div className="space-y-2.5">
            {banks.map((bank, idx) => {
              const pct =
                bank.actualCount > 0
                  ? Math.round((bank.attemptedCount / bank.actualCount) * 100)
                  : 0;
              const isRenaming = renamingId === bank.id;
              const isLegacy = bank.id === LEGACY_DEFAULT_BANK_ID || bank.isLegacy === true;
              const isLatest = idx === 0;
              return (
                <Card key={bank.id} className="space-y-2.5 p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      {isRenaming ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            aria-label="新题库名称"
                            className="min-h-[48px] min-w-[140px] flex-1 rounded-ctl border border-accent bg-surface px-3 text-[13.5px] text-ink focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleSaveRename(bank.id)}
                            className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-ctl bg-accent px-3.5 text-xs font-semibold text-on-accent disabled:opacity-50"
                          >
                            保存
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setRenamingId(null);
                              setRenameDraft('');
                              setError(null);
                            }}
                            className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-ctl border border-line bg-card px-3 text-xs text-muted hover:text-ink"
                          >
                            取消
                          </button>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h3 className="truncate text-[14px] font-semibold text-ink">
                            {bank.name}
                          </h3>
                          {isLatest ? (
                            <span className="shrink-0 whitespace-nowrap rounded bg-accent-soft px-1.5 py-0.5 text-[10.5px] font-medium text-accent">
                              最近导入
                            </span>
                          ) : null}
                          {isLegacy ? (
                            <span className="shrink-0 whitespace-nowrap rounded border border-line bg-surface-2 px-1.5 py-0.5 text-[10.5px] font-medium text-muted">
                              历史迁移
                            </span>
                          ) : null}
                        </div>
                      )}
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11.5px] text-muted">
                        <SubjectPill name={bank.category} className="whitespace-nowrap" />
                        <span className="shrink-0 whitespace-nowrap tabular-nums">{bank.actualCount} 题</span>
                        <span className="shrink-0 whitespace-nowrap">导入于 {formatDateTime(bank.importedAt)}</span>
                      </div>
                    </div>
                  </div>

                  {/* 已刷进度条 */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11.5px] text-muted tabular-nums">
                      <span>
                        已刷 {bank.attemptedCount} / {bank.actualCount} 题
                      </span>
                      <span>{pct}%</span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
                      <div
                        className="h-full rounded-full bg-accent transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-surface-2 pt-1.5 text-[12px]">
                    <span className="shrink-0 whitespace-nowrap text-faint">
                      {bank.linkedCardCount > 0 ? `关联 ${bank.linkedCardCount} 张记忆卡` : '无关联记忆卡'}
                    </span>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setDeletingBank(null);
                          setDeleteLinkedCards(false);
                          setRenamingId(bank.id);
                          setRenameDraft(bank.name);
                          setError(null);
                        }}
                        className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-ctl px-3 font-medium text-accent hover:bg-accent-soft/60"
                      >
                        重命名
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setRenamingId(null);
                          setDeletingBank(bank);
                          setDeleteLinkedCards(false);
                          setError(null);
                        }}
                        className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-ctl px-3 font-medium text-bad/90 hover:bg-bad-soft/70 hover:text-bad"
                      >
                        删除
                      </button>
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </Sheet>
  );
}
