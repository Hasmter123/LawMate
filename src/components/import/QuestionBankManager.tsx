/**
 * 管理本地题库抽屉（Sheet）：
 * - 按 importedAt 倒序展示所有已导入题库（名称、分类、导入时间、题量、已刷进度）；
 * - 支持单个题库重命名；
 * - 支持二次确认级联删除，并在存在关联 SM-2 记忆卡时让用户选择「同步清理」或「保留但解除关联」。
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';

import { Button, Card, EmptyState, Sheet, SubjectPill } from '@/components/kit';
import {
  deleteQuestionBankCascade,
  listQuestionBanksWithStats,
  renameQuestionBank,
  type CascadeCardPolicy,
  type QuestionBankSummary,
} from '@/db/repos/questionBanks';
import { formatDateTime } from '@/lib/format';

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
  const [cardPolicy, setCardPolicy] = useState<CascadeCardPolicy>('unlink');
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
      const res = await deleteQuestionBankCascade(deletingBank.id, cardPolicy);
      const cardTip =
        res.affectedCards > 0
          ? res.cardPolicy === 'delete'
            ? `，已同步清理 ${res.affectedCards} 张关联记忆卡`
            : `，已保留 ${res.affectedCards} 张记忆卡并解除原题关联`
          : '';
      const msg = `已删除「${deletingBank.name}」（共移除 ${res.deletedQuestions} 题${cardTip}）`;
      setDeletingBank(null);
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
        setError(null);
        onClose();
      }}
      title="管理本地题库"
      footer={
        <div className="flex justify-end">
          <Button variant="ghost" onClick={onClose}>
            完成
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
              <div className="space-y-2 rounded-ctl border border-line bg-surface p-3 text-xs">
                <p className="font-medium text-ink">
                  检测到 {deletingBank.linkedCardCount} 张关联的 SM-2 记忆卡，请选择处理方式：
                </p>
                <label className="flex cursor-pointer items-start gap-2">
                  <input
                    type="radio"
                    name="cascade-card-policy"
                    checked={cardPolicy === 'unlink'}
                    onChange={() => setCardPolicy('unlink')}
                    className="mt-0.5"
                  />
                  <span>
                    <strong className="text-ink">保留记忆卡但解除原题关联</strong>（推荐：不影响已积累的 SM-2 记忆进度）
                  </span>
                </label>
                <label className="flex cursor-pointer items-start gap-2">
                  <input
                    type="radio"
                    name="cascade-card-policy"
                    checked={cardPolicy === 'delete'}
                    onChange={() => setCardPolicy('delete')}
                    className="mt-0.5"
                  />
                  <span>
                    <strong className="text-bad">同步清理关联记忆卡</strong>（连同其复习记录一并删除）
                  </span>
                </label>
              </div>
            ) : null}

            <div className="flex justify-end gap-2 pt-1">
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => setDeletingBank(null)}
              >
                取消
              </Button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConfirmDelete()}
                className="rounded-ctl bg-bad px-3.5 py-2 text-xs font-medium text-white disabled:opacity-50"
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
              return (
                <Card key={bank.id} className="space-y-2.5 p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      {isRenaming ? (
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            aria-label="新题库名称"
                            className="min-w-0 flex-1 rounded-ctl border border-accent bg-surface px-2.5 py-1 text-[13px] text-ink focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleSaveRename(bank.id)}
                            className="shrink-0 rounded-ctl bg-accent px-2.5 py-1 text-xs font-medium text-on-accent disabled:opacity-50"
                          >
                            保存
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setRenamingId(null);
                              setRenameDraft('');
                            }}
                            className="shrink-0 text-xs text-muted hover:text-ink"
                          >
                            取消
                          </button>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h3 className="truncate text-[13.5px] font-semibold text-ink">
                            {bank.name}
                          </h3>
                          {idx === 0 ? (
                            <span className="rounded bg-accent-soft px-1.5 py-0.5 text-[10px] font-medium text-accent">
                              最新
                            </span>
                          ) : null}
                        </div>
                      )}
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted">
                        <SubjectPill name={bank.category} />
                        <span className="tabular-nums">{bank.actualCount} 题</span>
                        <span>导入于 {formatDateTime(bank.importedAt)}</span>
                      </div>
                    </div>
                  </div>

                  {/* 已刷进度条 */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] text-muted tabular-nums">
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

                  <div className="flex items-center justify-between border-t border-surface-2 pt-2 text-[11.5px]">
                    <span className="text-faint">
                      {bank.linkedCardCount > 0 ? `关联 ${bank.linkedCardCount} 张记忆卡` : '无关联记忆卡'}
                    </span>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setDeletingBank(null);
                          setRenamingId(bank.id);
                          setRenameDraft(bank.name);
                          setError(null);
                        }}
                        className="font-medium text-accent hover:underline"
                      >
                        重命名
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setRenamingId(null);
                          setDeletingBank(bank);
                          setCardPolicy('unlink');
                          setError(null);
                        }}
                        className="text-bad/85 hover:text-bad"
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
