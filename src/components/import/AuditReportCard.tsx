import { useState } from 'react';

import { Badge } from '@/components/Badge';
import {
  AUDIT_RULE_LABELS,
  AUDIT_SEVERITY_LABELS,
  AUDIT_SEVERITY_TONE,
  type AuditFinding,
  type AuditSummary,
} from '@/domain/auditEngine';

export interface AuditReportCardProps {
  summary: AuditSummary;
  findings: readonly AuditFinding[];
  lawCoverageNote: string;
}

/**
 * 导入安检报告摘要卡片（默认折叠明细，避免预检页信息过载）。
 * 严格遵循 docs/12-Android设计基准.md：卡片间距 8px、内边距 10px 12px、热区 >= 48px。
 */
export function AuditReportCard({
  summary,
  findings,
  lawCoverageNote,
}: AuditReportCardProps) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div
      className="rounded-xl border border-line bg-surface-2/40 px-3 py-2.5 text-[14px] leading-[1.6]"
      data-testid="audit-report-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[13px] font-semibold text-ink">本地安检报告（零 AI）</span>
          <Badge tone={summary.bySeverity.error > 0 ? 'bad' : 'neutral'}>
            阻断 {summary.bySeverity.error}
          </Badge>
          <Badge tone={summary.bySeverity.warn > 0 ? 'warn' : 'neutral'}>
            告警 {summary.bySeverity.warn}
          </Badge>
          <Badge tone="neutral">提示 {summary.bySeverity.info}</Badge>
        </div>

        {findings.length > 0 ? (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-ctl border border-line bg-card px-3 text-[12.5px] font-medium text-accent transition-colors duration-[180ms] hover:border-accent/50"
          >
            {expanded ? '收起异常明细' : `查看异常明细 (${findings.length})`}
          </button>
        ) : (
          <Badge tone="good">全部通过</Badge>
        )}
      </div>

      <p className="mt-1.5 text-[12px] leading-[1.55] text-muted">{lawCoverageNote}</p>

      {expanded && findings.length > 0 ? (
        <ul className="mt-2.5 space-y-2 border-t border-line pt-2.5">
          {findings.slice(0, 30).map((f) => (
            <li
              key={f.id}
              className="rounded-lg border border-line bg-card px-3 py-2.5 text-[13px] leading-[1.6]"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge tone={AUDIT_SEVERITY_TONE[f.severity]}>
                  {AUDIT_SEVERITY_LABELS[f.severity]}
                </Badge>
                <Badge tone="neutral">{AUDIT_RULE_LABELS[f.ruleCode]}</Badge>
                <span className="font-mono text-[11.5px] text-faint">
                  #{f.questionIndex + 1} · {f.questionId}
                </span>
              </div>
              <p className="mt-1 font-medium text-ink">{f.summary}</p>
              {f.evidence ? (
                <p className="mt-0.5 text-[12px] text-muted">{f.evidence}</p>
              ) : null}
            </li>
          ))}
          {findings.length > 30 ? (
            <li className="text-center text-[12px] text-muted">
              仅展示前 30 条，导入后可在「异常待审」抽屉中查看全部 {findings.length} 条
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}
