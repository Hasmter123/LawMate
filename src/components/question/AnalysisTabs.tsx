/**
 * 解析区三标签折叠面板（「核心考点」「法条依据」「逐项解析」）。
 *
 * 提交答案后默认仅展开「核心考点」，减少移动端首屏视觉压迫感；
 * 需深挖条文原文或每个干扰项解析时一键切 Tab 查看。
 */
import { useMemo, useState } from 'react';

import { LinkedLegalText } from '@/components/question/LinkedLegalText';
import type { DisplayOption } from '@/domain/optionShuffle';
import type { ReadingScale } from '@/domain/readingPrefs';
import { parseLegalTextSegments, type StatuteRefTarget } from '@/domain/statuteRef';
import type { Question } from '@/schemas';

type AnalysisTab = 'core' | 'statute' | 'options';

/** 从解析中提取前 1~2 句作为精炼「核心考点」结论。 */
function extractCoreSummary(analysis: string): string {
  const clean = analysis.trim();
  if (!clean) return '';
  if (clean.length <= 120) return clean;
  const sentences = clean
    .split(/(?<=[。！？；])/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (sentences.length <= 2) return clean;
  let acc = '';
  for (const s of sentences) {
    if (acc && acc.length + s.length > 135) break;
    acc += s;
  }
  return acc || sentences[0]!;
}

/** 收集题干、解析和逐项说明中出现的所有不重复法条引用。 */
function collectStatuteRefs(question: Question): StatuteRefTarget[] {
  const combined = [
    question.analysis,
    question.stem,
    ...question.options.map((o) => o.explain),
  ].join('\n');
  const seen = new Set<string>();
  const refs: StatuteRefTarget[] = [];
  for (const seg of parseLegalTextSegments(combined)) {
    if (seg.kind !== 'statute') continue;
    if (seen.has(seg.target.raw)) continue;
    seen.add(seg.target.raw);
    refs.push(seg.target);
  }
  return refs;
}

/** 从解析中筛选包含法条或“依据/根据/规定”的规范句。 */
function extractStatutorySentences(analysis: string): string[] {
  return analysis
    .split(/(?<=[。！？；\n])/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && /《[^》]+》|第[0-9一二三四五六七八九十百千]+条|依据|规定/.test(s));
}

export function AnalysisTabs({
  question,
  displayOptions,
  correctOriginalKeys,
  selectedOriginalKeys,
  scale,
  highlightActors,
  onOpenStatute,
}: {
  question: Question;
  displayOptions: readonly DisplayOption[];
  correctOriginalKeys: readonly string[];
  selectedOriginalKeys: readonly string[];
  scale: ReadingScale;
  highlightActors: boolean;
  onOpenStatute: (target?: StatuteRefTarget) => void;
}) {
  const [activeTab, setActiveTab] = useState<AnalysisTab>('core');

  const statuteRefs = useMemo(() => collectStatuteRefs(question), [question]);
  const statutoryLines = useMemo(
    () => extractStatutorySentences(question.analysis),
    [question.analysis],
  );
  const coreSummary = useMemo(
    () => extractCoreSummary(question.analysis),
    [question.analysis],
  );

  const tabs: { id: AnalysisTab; label: string; count?: number }[] = [
    { id: 'core', label: '核心考点' },
    { id: 'statute', label: '法条依据', count: statuteRefs.length || undefined },
    { id: 'options', label: '逐项解析', count: displayOptions.length || undefined },
  ];

  const bodyStyle = {
    fontSize: `${scale.analysisFontPx}px`,
    lineHeight: scale.analysisLineHeight,
  };

  return (
    <div className="mt-3 border-t border-line/70 pt-3">
      <div
        role="tablist"
        aria-label="解析维度"
        className="flex items-center gap-1 rounded-ctl bg-surface-2/80 p-1"
      >
        {tabs.map((t) => {
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(t.id)}
              className={`lm-press flex-1 rounded-[9px] px-2 py-1.5 text-[12px] font-medium transition-colors ${
                active
                  ? 'bg-card text-accent shadow-xs font-semibold'
                  : 'text-muted hover:text-ink'
              }`}
            >
              {t.label}
              {t.count ? (
                <span className="ml-1 text-[10.5px] opacity-75 tabular-nums">{t.count}</span>
              ) : null}
            </button>
          );
        })}
      </div>

      <div className="mt-3" style={bodyStyle}>
        {activeTab === 'core' ? (
          <div className="space-y-2.5">
            {question.tags.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {question.tags.slice(0, 5).map((tag) => (
                  <span
                    key={tag}
                    className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-ink-2"
                  >
                    #{tag}
                  </span>
                ))}
              </div>
            ) : null}
            {coreSummary ? (
              <p className="lm-prose whitespace-pre-wrap text-ink-2">
                <LinkedLegalText
                  text={coreSummary}
                  onOpenStatute={onOpenStatute}
                  highlightActors={highlightActors}
                />
              </p>
            ) : (
              <p className="text-muted">本题暂无解析文本，可切换「逐项解析」核对答案。</p>
            )}
            {question.analysis.length > coreSummary.length + 10 ? (
              <button
                type="button"
                onClick={() => setActiveTab('options')}
                className="text-xs font-medium text-accent hover:underline"
              >
                展开完整解析与逐项辨析 →
              </button>
            ) : null}
          </div>
        ) : activeTab === 'statute' ? (
          <div className="space-y-2.5">
            {statuteRefs.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {statuteRefs.map((ref) => (
                  <button
                    key={ref.raw}
                    type="button"
                    onClick={() => onOpenStatute(ref)}
                    className="lm-press inline-flex items-center gap-1 rounded-ctl border border-accent/35 bg-accent-soft px-2.5 py-1 text-xs font-medium text-accent hover:border-accent"
                  >
                    <span>{ref.raw}</span>
                    <span className="text-[10.5px] opacity-75">直查</span>
                  </button>
                ))}
              </div>
            ) : null}
            {statutoryLines.length > 0 ? (
              <div className="space-y-2 text-ink-2">
                {statutoryLines.map((line, i) => (
                  <p key={i} className="lm-prose whitespace-pre-wrap">
                    <LinkedLegalText
                      text={line}
                      onOpenStatute={onOpenStatute}
                      highlightActors={highlightActors}
                    />
                  </p>
                ))}
              </div>
            ) : statuteRefs.length === 0 ? (
              <div className="flex items-center justify-between gap-2 rounded-ctl border border-line bg-surface-2/40 px-3 py-2.5 text-xs text-muted">
                <span>解析未显式标注具体条号，可随时打开考场法典检索。</span>
                <button
                  type="button"
                  onClick={() => onOpenStatute()}
                  className="shrink-0 font-medium text-accent hover:underline"
                >
                  查法条
                </button>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="space-y-2.5">
            {displayOptions.length > 0 ? (
              <ul className="space-y-2">
                {displayOptions.map((o) => {
                  const isCorrect = correctOriginalKeys.includes(o.originalKey);
                  const isPicked = selectedOriginalKeys.includes(o.originalKey);
                  return (
                    <li
                      key={o.originalKey}
                      className={`rounded-ctl border px-3 py-2 ${
                        isCorrect
                          ? 'border-good/35 bg-good/5'
                          : isPicked
                            ? 'border-bad/35 bg-bad/5'
                            : 'border-line bg-surface/60'
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        <span
                          className={`mt-0.5 shrink-0 font-semibold ${
                            isCorrect ? 'text-good' : isPicked ? 'text-bad' : 'text-muted'
                          }`}
                        >
                          {o.displayKey}.
                        </span>
                        <div className="min-w-0 flex-1 space-y-1">
                          <p className="text-ink">
                            {o.text}
                            {isCorrect ? (
                              <span className="ml-1.5 text-[11px] font-medium text-good">
                                [正确]
                              </span>
                            ) : isPicked ? (
                              <span className="ml-1.5 text-[11px] font-medium text-bad">
                                [你的错选]
                              </span>
                            ) : null}
                          </p>
                          {o.explain ? (
                            <p className="text-[0.92em] text-muted">
                              <LinkedLegalText
                                text={o.explain}
                                onOpenStatute={onOpenStatute}
                                highlightActors={highlightActors}
                              />
                            </p>
                          ) : null}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : null}
            {question.analysis ? (
              <div className="rounded-ctl border border-line bg-surface-2/40 px-3 py-2.5 text-ink-2">
                <p className="mb-1 text-[11.5px] font-semibold text-ink">完整解析</p>
                <p className="lm-prose whitespace-pre-wrap">
                  <LinkedLegalText
                    text={question.analysis}
                    onOpenStatute={onOpenStatute}
                    highlightActors={highlightActors}
                  />
                </p>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
