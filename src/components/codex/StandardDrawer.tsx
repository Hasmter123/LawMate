import { useState } from 'react';

import { Badge } from '@/components/Badge';
import { Sheet, SubjectPill } from '@/components/kit';
import { splitRuleHighlights } from '@/domain/atomicCard';
import type { KnowledgeStandard } from '@/schemas';
import { upsertCardsFromStandard } from '@/useCases/review';
import { SUBJECT_LABELS } from '@shared/constants';

export interface StandardDrawerProps {
  standard: KnowledgeStandard | null;
  onClose: () => void;
  onNotify?: (msg: string) => void;
  onJumpStatute?: (statuteId: string) => void;
}

const VERIFICATION_LABELS: Record<KnowledgeStandard['verificationStatus'], string> = {
  draft: '草稿',
  cross_checked: '交叉核校',
  human_verified: '人工核定',
  deprecated: '已废止',
};

const CREDIT_LABELS: Record<'full' | 'partial' | 'none', string> = {
  full: '得满分',
  partial: '得半分',
  none: '不得分',
};

/**
 * 知识标准卡只读详情抽屉：
 * - 正文 15px / line-height 1.72，支持 `【术语】` 加粗高亮；
 * - 展示法条依据、学说争议替代口径与 SM-2 闪卡种子；
 * - 底部提供 M3 48px 热区「加入 / 刷新 SM-2 记忆卡」（幂等保留复习进度）。
 */
export function StandardDrawer({
  standard,
  onClose,
  onNotify,
  onJumpStatute,
}: StandardDrawerProps) {
  const [saving, setSaving] = useState(false);

  async function handleDeriveCards() {
    if (!standard || saving) return;
    setSaving(true);
    try {
      const res = await upsertCardsFromStandard(standard);
      if (res.skippedNoSeed > 0) {
        onNotify?.('该标准卡未附带闪卡种子');
      } else if (res.created > 0) {
        onNotify?.(`已派生 ${res.created} 张 SM-2 记忆卡（保留既有复习进度）`);
      } else {
        onNotify?.(`已刷新 ${res.updated} 张 SM-2 记忆卡内容，复习进度保持不变`);
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Sheet
      open={standard !== null}
      onClose={onClose}
      title="知识标准"
      footer={
        <div className="flex items-center gap-2 pb-[env(safe-area-inset-bottom)]">
          {standard?.flashcardSeed ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleDeriveCards()}
              className="inline-flex min-h-[48px] min-w-[48px] flex-1 items-center justify-center whitespace-nowrap rounded-ctl border border-accent/40 bg-accent-soft px-3 text-[14px] font-medium text-accent disabled:opacity-50"
            >
              {saving ? '处理中…' : '加入 / 刷新 SM-2 记忆卡'}
            </button>
          ) : null}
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
      {standard ? (
        <div className="space-y-3.5" data-testid="standard-drawer">
          <div>
            <div className="flex flex-wrap items-center gap-1.5">
              <SubjectPill name={SUBJECT_LABELS[standard.subjectId] ?? standard.subjectId} />
              <Badge tone="neutral">{standard.domain === 'exam' ? '法考口径' : '学术口径'}</Badge>
              <Badge tone={standard.verificationStatus === 'human_verified' ? 'good' : 'warn'}>
                {VERIFICATION_LABELS[standard.verificationStatus]}
              </Badge>
              {standard.applicableYear ? (
                <Badge tone="neutral">{standard.applicableYear} 版</Badge>
              ) : null}
            </div>
            <h2 className="mt-2 font-display text-[17px] leading-snug font-bold text-ink">
              {standard.title}
            </h2>
            <p className="mt-1 text-[12px] text-muted">
              专题：{standard.topic} · 包版本 {standard.packVersion}
            </p>
          </div>

          {/* 核心规则 */}
          <div className="rounded-xl border border-accent/25 bg-accent-soft/50 px-3 py-2.5">
            <div className="text-[12px] font-bold text-accent">权威规范 / 通说结论</div>
            <p className="mt-1.5 text-[15px] leading-[1.72] tracking-[0.02em] text-ink">
              {splitRuleHighlights(standard.canonicalRule).map((seg, i) =>
                seg.strong ? (
                  <strong key={i} className="font-semibold text-accent">
                    {seg.text}
                  </strong>
                ) : (
                  <span key={i}>{seg.text}</span>
                ),
              )}
            </p>
          </div>

          {/* 法条依据 */}
          {standard.statutoryBasis || standard.statuteIds.length > 0 || standard.lawCitations.length > 0 ? (
            <div className="rounded-xl border border-line bg-card px-3 py-2.5 text-[14px] leading-[1.6]">
              <div className="text-[12px] font-bold text-ink">法条依据</div>
              {standard.statutoryBasis ? (
                <p className="mt-1 text-ink-2">{standard.statutoryBasis}</p>
              ) : null}
              {standard.lawCitations.length > 0 ? (
                <ul className="mt-1.5 space-y-1 text-[13px] text-muted">
                  {standard.lawCitations.map((c, idx) => (
                    <li key={`${c.lawName}-${c.articleNo}-${idx}`}>
                      《{c.lawName}》{c.articleNo}
                      {c.effectiveStatus !== 'in_force' ? `（${c.effectiveStatus}）` : ''}
                      {c.note ? ` · ${c.note}` : ''}
                    </li>
                  ))}
                </ul>
              ) : null}
              {standard.statuteIds.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {standard.statuteIds.map((stId) => (
                    <button
                      key={stId}
                      type="button"
                      onClick={() => onJumpStatute?.(stId)}
                      className="inline-flex min-h-[40px] items-center rounded-lg border border-line-strong bg-paper px-2.5 font-mono text-[12px] text-accent hover:border-accent"
                    >
                      {stId}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          {/* 学说争议替代口径 */}
          {standard.alternativeViews.length > 0 ? (
            <div className="space-y-2 rounded-xl border border-warn/40 bg-warn-soft/30 px-3 py-2.5">
              <div className="text-[12px] font-bold text-warn">
                学说争议与替代口径（{standard.alternativeViews.length}）
              </div>
              {standard.alternativeViews.map((v, idx) => (
                <div
                  key={`${v.school}-${idx}`}
                  className="rounded-lg border border-line bg-card px-3 py-2 text-[14px] leading-[1.6]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="font-semibold text-ink">{v.school}</span>
                    <Badge tone={v.credit === 'full' ? 'good' : v.credit === 'partial' ? 'warn' : 'neutral'}>
                      {CREDIT_LABELS[v.credit]}
                    </Badge>
                  </div>
                  <p className="mt-1 text-ink-2">{v.conclusion}</p>
                  {v.note ? <p className="mt-0.5 text-[12px] text-muted">{v.note}</p> : null}
                </div>
              ))}
            </div>
          ) : null}

          {/* 来源与标签 */}
          {standard.sources.length > 0 ? (
            <p className="text-[12px] text-muted">核校来源：{standard.sources.join(' · ')}</p>
          ) : null}
        </div>
      ) : null}
    </Sheet>
  );
}
