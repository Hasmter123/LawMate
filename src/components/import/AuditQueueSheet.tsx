import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';

import { Badge } from '@/components/Badge';
import { Sheet } from '@/components/kit';
import { db } from '@/db/db';
import { updateAuditQueueStatus } from '@/db/repos/standards';
import {
  AUDIT_RULE_LABELS,
  AUDIT_SEVERITY_LABELS,
  AUDIT_SEVERITY_TONE,
} from '@/domain/auditEngine';
import type { AuditQueueItem, AuditSeverity, KnowledgeStandard, Question } from '@/schemas';

export interface AuditQueueSheetProps {
  open: boolean;
  onClose: () => void;
}

type StatusFilter = 'pending' | 'closed';

/** 拼装外部 AI 深度审查 Prompt（纯本地文本，不内置 API Key、不发起网络请求）。 */
function buildAiDeepReviewPrompt(
  item: AuditQueueItem,
  question?: Question,
  standards: readonly KnowledgeStandard[] = [],
): string {
  const stdBlock =
    standards.length > 0
      ? standards
          .map(
            (s) =>
              `- [${s.id}] ${s.title}\n  现行规则：${s.canonicalRule}\n  法条依据：${s.statutoryBasis || '未注'}`,
          )
          .join('\n')
      : '（本题暂未匹配本地知识标准卡）';

  const qBlock = question
    ? `题干：${question.stem}\n选项：\n${question.options.map((o) => `${o.key}. ${o.text}`).join('\n') || '（主观题无选项）'}\n参考答案：${question.answerKeys.join('、') || '（见采分点）'}\n解析：${question.analysis || '（无）'}`
    : `题目 ID：${item.questionId}（本地题库未找到原题）`;

  return `你是一位精通中国法考与现行有效法律的审题专家。请复核以下触发本地安检规则的题目，严格核对现行有效法条与主流通说，严禁编造条号：

【触发的本地规则】
- 规则代码：${item.ruleCode}（${AUDIT_RULE_LABELS[item.ruleCode]}）
- 告警摘要：${item.summary}
- 命中依据：${item.evidence || '无'}

【原题内容】
${qBlock}

【关联本地知识标准】
${stdBlock}

请用简洁中文给出审查结论（3 点以内）：1) 是否存在实质性错漏或旧法过时；2) 准确现行法条/通说依据；3) 建议修改方案或放行理由。`;
}

/**
 * 异常待审列表抽屉（M3 48px 触控热区 + 360px 窄屏纵向全宽排版 + 底部安全区留白）。
 */
export function AuditQueueSheet({ open, onClose }: AuditQueueSheetProps) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('pending');
  const [severityFilter, setSeverityFilter] = useState<'all' | AuditSeverity>('all');
  const [aiOpenId, setAiOpenId] = useState<string | null>(null);
  const [noteDraftById, setNoteDraftById] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const items = useLiveQuery(
    () => (open ? db.audit_queue.toArray() : Promise.resolve([] as AuditQueueItem[])),
    [open],
    [] as AuditQueueItem[],
  );
  const questions = useLiveQuery(
    () => (open ? db.questions.toArray() : Promise.resolve([] as Question[])),
    [open],
    [] as Question[],
  );
  const standards = useLiveQuery(
    () => (open ? db.knowledge_standards.toArray() : Promise.resolve([] as KnowledgeStandard[])),
    [open],
    [] as KnowledgeStandard[],
  );

  const questionMap = useMemo(() => new Map(questions.map((q) => [q.id, q])), [questions]);
  const standardMap = useMemo(() => new Map(standards.map((s) => [s.id, s])), [standards]);

  const filtered = useMemo(() => {
    const severityOrder: Record<AuditSeverity, number> = { error: 0, warn: 1, info: 2 };
    return items
      .filter((item) => {
        const isPending = item.status === 'open' || item.status === 'ai_queued';
        if (statusFilter === 'pending' && !isPending) return false;
        if (statusFilter === 'closed' && isPending) return false;
        if (severityFilter !== 'all' && item.severity !== severityFilter) return false;
        return true;
      })
      .sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity] || b.updatedAt - a.updatedAt);
  }, [items, statusFilter, severityFilter]);

  const pendingCount = useMemo(
    () => items.filter((i) => i.status === 'open' || i.status === 'ai_queued').length,
    [items],
  );
  const closedCount = items.length - pendingCount;

  function showToast(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2200);
  }

  async function handleAction(item: AuditQueueItem, nextStatus: 'resolved' | 'ignored') {
    await updateAuditQueueStatus(item.id, nextStatus);
    if (aiOpenId === item.id) setAiOpenId(null);
    showToast(nextStatus === 'resolved' ? '已确认放行' : '已忽略该条提示');
  }

  async function handleCopyPrompt(item: AuditQueueItem) {
    const q = questionMap.get(item.questionId);
    const matchedStds = item.matchedStandardIds
      .map((id) => standardMap.get(id))
      .filter((s): s is KnowledgeStandard => s !== undefined);
    const prompt = buildAiDeepReviewPrompt(item, q, matchedStds);
    try {
      await navigator.clipboard.writeText(prompt);
      setCopiedId(item.id);
      window.setTimeout(() => setCopiedId(null), 1800);
      showToast('已复制深审 Prompt，可粘贴给外部大模型');
    } catch {
      showToast('剪贴板不可用，请手动复制');
    }
  }

  async function handleSaveAiNote(item: AuditQueueItem, markResolved: boolean) {
    const note = (noteDraftById[item.id] ?? item.aiReviewNote ?? '').trim();
    if (!note) return;
    await updateAuditQueueStatus(item.id, markResolved ? 'resolved' : 'ai_queued', {
      aiReviewNote: note.slice(0, 2000),
    });
    setAiOpenId(null);
    showToast(markResolved ? '已保存审查结论并放行' : '已保存 AI 深审记录');
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="异常待审队列"
      footer={
        <div className="flex items-center justify-between gap-2 pb-[env(safe-area-inset-bottom)]">
          <span className="text-[12px] text-muted">
            待审 {pendingCount} · 已处理 {closedCount}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-ctl bg-accent px-5 text-[14px] font-medium text-on-accent"
          >
            关闭
          </button>
        </div>
      }
    >
      <div className="space-y-3" data-testid="audit-queue-sheet">
        {/* 状态与严重度双行紧凑筛选 */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setStatusFilter('pending')}
            className={`inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-ctl border px-3.5 text-[13px] font-medium transition-colors duration-[180ms] ${
              statusFilter === 'pending'
                ? 'border-accent bg-accent-soft text-accent'
                : 'border-line bg-card text-muted'
            }`}
          >
            待审 ({pendingCount})
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('closed')}
            className={`inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-ctl border px-3.5 text-[13px] font-medium transition-colors duration-[180ms] ${
              statusFilter === 'closed'
                ? 'border-accent bg-accent-soft text-accent'
                : 'border-line bg-card text-muted'
            }`}
          >
            已处理 ({closedCount})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['all', '全部'],
              ['error', '阻断'],
              ['warn', '告警'],
              ['info', '提示'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setSeverityFilter(val)}
              className={`inline-flex min-h-[40px] shrink-0 items-center justify-center whitespace-nowrap rounded-full border px-3 text-[12px] font-medium transition-colors duration-[180ms] ${
                severityFilter === val
                  ? 'border-accent bg-accent text-on-accent'
                  : 'border-line bg-card text-muted'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {toast ? (
          <p className="rounded-lg border border-accent/30 bg-accent-soft px-3 py-2 text-[12.5px] text-accent" role="status">
            {toast}
          </p>
        ) : null}

        {filtered.length === 0 ? (
          <div className="rounded-xl border border-line bg-surface-2/40 px-4 py-8 text-center text-[14px] text-muted">
            {statusFilter === 'pending' ? '当前没有待审异常条目' : '暂无已处理的历史记录'}
          </div>
        ) : (
          <ul className="space-y-2">
            {filtered.map((item) => {
              const q = questionMap.get(item.questionId);
              const isAiOpen = aiOpenId === item.id;
              const draft = noteDraftById[item.id] ?? item.aiReviewNote ?? '';
              return (
                <li
                  key={item.id}
                  className="rounded-xl border border-line bg-card px-3 py-2.5 text-[14px] leading-[1.6]"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone={AUDIT_SEVERITY_TONE[item.severity]}>
                      {AUDIT_SEVERITY_LABELS[item.severity]}
                    </Badge>
                    <Badge tone="neutral">{AUDIT_RULE_LABELS[item.ruleCode]}</Badge>
                    {item.status === 'ai_queued' ? <Badge tone="accent">已存深审</Badge> : null}
                    {item.status === 'resolved' ? <Badge tone="good">已放行</Badge> : null}
                    {item.status === 'ignored' ? <Badge tone="neutral">已忽略</Badge> : null}
                  </div>

                  <p className="mt-1.5 font-medium text-ink">{item.summary}</p>
                  {q ? (
                    <p className="mt-1 line-clamp-2 text-[13px] text-ink-2">
                      原题：{q.stem}
                    </p>
                  ) : (
                    <p className="mt-1 font-mono text-[12px] text-faint">ID: {item.questionId}</p>
                  )}
                  {item.evidence ? (
                    <p className="mt-1 rounded bg-surface-2/60 px-2 py-1 text-[12px] text-muted">
                      {item.evidence}
                    </p>
                  ) : null}
                  {item.aiReviewNote ? (
                    <p className="mt-1 rounded border border-accent/25 bg-accent-soft/40 px-2 py-1 text-[12px] text-ink-2">
                      审查备注：{item.aiReviewNote}
                    </p>
                  ) : null}

                  {/* 底部独立操作行（M3 48px 达标热区，360px 窄屏不挤压换行） */}
                  <div className="mt-2.5 flex flex-wrap items-center justify-end gap-2 border-t border-surface-2 pt-2">
                    <button
                      type="button"
                      onClick={() => void handleAction(item, 'ignored')}
                      className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-ctl border border-line bg-card px-3 text-[13px] font-medium text-muted hover:text-ink"
                    >
                      忽略
                    </button>
                    <button
                      type="button"
                      aria-expanded={isAiOpen}
                      onClick={() => setAiOpenId(isAiOpen ? null : item.id)}
                      className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-ctl border border-accent/40 bg-accent-soft px-3 text-[13px] font-medium text-accent"
                    >
                      AI 深审
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleAction(item, 'resolved')}
                      className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-ctl bg-accent px-3.5 text-[13px] font-medium text-on-accent"
                    >
                      放行
                    </button>
                  </div>

                  {isAiOpen ? (
                    <div className="mt-2.5 space-y-2 rounded-lg border border-accent/30 bg-paper p-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[12px] font-medium text-ink">
                          手工触发 AI 深度审查（本地零 Key）
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyPrompt(item)}
                          className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-ctl border border-line bg-card px-3 text-[12.5px] font-medium text-accent"
                        >
                          {copiedId === item.id ? '已复制 Prompt' : '复制深审 Prompt'}
                        </button>
                      </div>
                      <textarea
                        value={draft}
                        onChange={(e) =>
                          setNoteDraftById((prev) => ({ ...prev, [item.id]: e.target.value }))
                        }
                        rows={3}
                        placeholder="粘贴外部 AI 返回的核校结论或人工复核记录…"
                        className="w-full resize-none rounded-lg border border-line-strong bg-card px-3 py-2 text-[13px] leading-[1.6]"
                      />
                      <div className="flex flex-wrap justify-end gap-2">
                        <button
                          type="button"
                          disabled={!draft.trim()}
                          onClick={() => void handleSaveAiNote(item, false)}
                          className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-ctl border border-line bg-card px-3 text-[13px] font-medium text-ink disabled:opacity-40"
                        >
                          仅存备注
                        </button>
                        <button
                          type="button"
                          disabled={!draft.trim()}
                          onClick={() => void handleSaveAiNote(item, true)}
                          className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-ctl bg-accent px-3.5 text-[13px] font-medium text-on-accent disabled:opacity-40"
                        >
                          保存并放行
                        </button>
                      </div>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Sheet>
  );
}
