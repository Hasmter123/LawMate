import { useState } from 'react';

import {
  SAMPLE_CASES,
  SAMPLE_STATUTES,
  type CaseEntry,
  type StatuteEntry,
} from '@/domain/sampleLibrary';

/**
 * 知识中心「法条 / 案例」的阅读台。
 *
 * 结构照印刷品的法子来：正文单栏、条号与案号用等宽体、右侧一列争点索引。
 * 争点索引不是装饰——它用同一套词表把两份内容串起来，点一个争点，两个 tab 的命中项都跟着变。
 * 手机上右侧栏放不下，同一份索引改成正文上方的一排 chip，功能不减。
 *
 * 数据是占位的（domain/sampleLibrary.ts），所以每个面板顶部都标「示例」，
 * 不做成看起来已经接好的权威库。
 */

type IssueRow = { issue: string; statutes: number; cases: number };

function buildIssueIndex(): IssueRow[] {
  const map = new Map<string, IssueRow>();
  const bump = (key: 'statutes' | 'cases', issue: string) => {
    const row = map.get(issue) ?? { issue, statutes: 0, cases: 0 };
    row[key] += 1;
    map.set(issue, row);
  };
  for (const s of SAMPLE_STATUTES) for (const i of s.issues) bump('statutes', i);
  for (const c of SAMPLE_CASES) for (const i of c.issues) bump('cases', i);
  return [...map.values()].sort(
    (a, b) => b.statutes + b.cases - (a.statutes + a.cases) || a.issue.localeCompare(b.issue),
  );
}

function SampleNotice({ children }: { children: React.ReactNode }) {
  return (
    <p className="mb-4 border-l-2 border-warn bg-surface-2 px-3 py-2 text-[12.5px] leading-relaxed text-ink-2">
      <span className="lm-mono mr-1.5 text-warn">示例</span>
      {children}
    </p>
  );
}

function IssueButton({
  row,
  active,
  onClick,
  variant = 'rail',
}: {
  row: IssueRow;
  active: boolean;
  onClick: () => void;
  variant?: 'rail' | 'chip';
}) {
  if (variant === 'chip') {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-pressed={active}
        className={`rounded-ctl border px-2 py-1 text-[12px] transition-colors ${
          active
            ? 'border-accent bg-accent-soft text-accent'
            : 'border-line text-ink-2 hover:bg-surface-2'
        }`}
      >
        {row.issue}
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`flex w-full items-baseline justify-between gap-2 border-b border-line py-2 text-left text-[12.5px] transition-colors ${
        active ? 'text-accent' : 'text-ink-2 hover:text-ink'
      }`}
    >
      <span className="min-w-0 truncate">{row.issue}</span>
      <span className="lm-mono shrink-0 text-[11px] text-muted">{row.statutes + row.cases}</span>
    </button>
  );
}

function StatuteItem({ s, index }: { s: StatuteEntry; index: number }) {
  return (
    <li className="border-b border-line py-5">
      <div className="flex items-baseline gap-4">
        <span className="lm-mono w-6 shrink-0 text-right text-[12px] text-muted/70">
          {String(index + 1).padStart(2, '0')}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="font-display text-[17px] leading-snug font-semibold text-ink">
            {s.law} {s.article}
            <span className="ml-2 text-[13px] font-normal text-muted">{s.heading}</span>
          </h3>

          <div className="mt-2.5 space-y-1.5">
            {s.paragraphs.map((para, i) => (
              <p key={i} className="text-sm leading-[1.8] text-ink-2 lm-prose">
                {para}
              </p>
            ))}
          </div>

          <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1">
            {s.issues.map((issue) => (
              <span
                key={issue}
                className="border-b border-dashed border-line-strong pb-px text-[12px] text-ink-2"
              >
                {issue}
              </span>
            ))}
          </p>

          <p className="lm-mono mt-2.5 text-[11px] text-muted">
            {s.versionNote}
            {' · '}
            <a
              href={s.source}
              target="_blank"
              rel="noreferrer"
              className="underline decoration-line-strong underline-offset-2 hover:text-accent"
            >
              原文出处
            </a>
          </p>
        </div>
      </div>
    </li>
  );
}

function CaseItem({ c, index }: { c: CaseEntry; index: number }) {
  return (
    <li className="border-b border-line py-5">
      <div className="flex items-baseline gap-4">
        <span className="lm-mono w-6 shrink-0 text-right text-[12px] text-muted/70">
          {String(index + 1).padStart(2, '0')}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="font-display text-[16.5px] leading-snug font-semibold text-ink">
            {c.title}
          </h3>
          <p className="lm-mono mt-1.5 text-[12px] text-muted">
            {[c.caseNo || null, c.court, String(c.year)].filter(Boolean).join(' · ')}
          </p>
          <p className="mt-2.5 text-sm leading-[1.8] text-ink-2 lm-prose">{c.holding}</p>
          <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1">
            {c.statutes.map((st) => (
              <span
                key={st}
                className="border-b border-dashed border-line-strong pb-px text-[12px] text-ink-2"
              >
                {st}
              </span>
            ))}
          </p>
        </div>
      </div>
    </li>
  );
}

export function ReferenceView({ tab }: { tab: 'statute' | 'case' }) {
  const [issue, setIssue] = useState<string | null>(null);
  const index = buildIssueIndex();
  const toggle = (next: string) => setIssue((cur) => (cur === next ? null : next));

  const statutes = SAMPLE_STATUTES.filter((s) => !issue || s.issues.includes(issue));
  const cases = SAMPLE_CASES.filter((c) => !issue || c.issues.includes(issue));
  const empty = tab === 'statute' ? statutes.length === 0 : cases.length === 0;

  return (
    <div className="grid gap-x-8 xl:grid-cols-[minmax(0,1fr)_196px]">
      <div className="min-w-0">
        <SampleNotice>
          {tab === 'statute'
            ? '条文取自政府公开页、逐字复制；正式接入前不参与判分与复习调度（缺 lawVersionId 与生效日）。'
            : '案号与要旨待逐案核验；案例题涉及主观评分，暂不进入练习与复习。'}
        </SampleNotice>

        {/* 窄屏没有右侧栏的位置：同一份争点索引改成正文上方的一排 chip */}
        <div className="mb-4 flex flex-wrap items-center gap-1.5 xl:hidden">
          {index.map((row) => (
            <IssueButton
              key={row.issue}
              row={row}
              variant="chip"
              active={issue === row.issue}
              onClick={() => toggle(row.issue)}
            />
          ))}
        </div>

        {issue ? (
          <p className="mb-2 flex items-center gap-2 text-[12.5px] text-muted">
            <span className="lm-mono">争点：{issue}</span>
            <button
              type="button"
              onClick={() => setIssue(null)}
              className="underline decoration-line-strong underline-offset-2 hover:text-ink"
            >
              清除
            </button>
          </p>
        ) : null}

        {empty ? (
          <p className="border-t border-line py-8 text-center text-sm text-muted">
            这个争点下暂无{tab === 'statute' ? '条文' : '案例'}。
          </p>
        ) : (
          <ul className="border-t border-line">
            {tab === 'statute'
              ? statutes.map((s, i) => <StatuteItem key={s.id} s={s} index={i} />)
              : cases.map((c, i) => <CaseItem key={c.id} c={c} index={i} />)}
          </ul>
        )}
      </div>

      <aside className="hidden xl:block">
        <h2 className="lm-mono border-b border-line pb-2 text-[10.5px] tracking-[0.1em] text-muted">
          争点
        </h2>
        <ul>
          {index.map((row) => (
            <li key={row.issue}>
              <IssueButton
                row={row}
                active={issue === row.issue}
                onClick={() => toggle(row.issue)}
              />
            </li>
          ))}
        </ul>
        <p className="lm-mono mt-3 text-[10.5px] leading-relaxed text-muted/80">
          数字＝该争点下条文与案例的合计
        </p>
      </aside>
    </div>
  );
}
