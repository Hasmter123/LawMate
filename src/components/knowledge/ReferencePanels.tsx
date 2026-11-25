import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';

import { btn } from '@/components/ui';
import { db } from '@/db/db';
import type { CaseEntry, Statute } from '@/schemas';
import {
  buildIssueIndex,
  fetchLibraryStats,
  listCases,
  listStatutes,
  loadLawLibrary,
} from '@/db/repos/law';

/**
 * 知识中心「法条 / 案例」的阅读台。
 *
 * 结构照印刷品的法子来：正文单栏、条号与案号用等宽体、右侧一列争点索引。
 * 争点索引不是装饰——它用同一套词表把两份内容串起来，点一个争点，两个 tab 的命中项都跟着变。
 * 手机上右侧栏放不下，同一份索引改成正文上方的一排 chip，功能不减。
 *
 * 数据全部来自本机库（statutes / cases 两张表）；空库时给一个「载入内置法条」的入口，
 * 内置内容来自政府公开页、逐字复制，不是生成的。
 */

type IssueRow = { issue: string; statutes: number; cases: number };

function SourceNotice({ children }: { children: React.ReactNode }) {
  return (
    <p className="mb-4 border-l-2 border-line-strong bg-surface-2 px-3 py-2 text-[12.5px] leading-relaxed text-ink-2">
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

function StatuteItem({
  s,
  index,
  versionLabel,
  expanded,
  onToggle,
}: {
  s: Statute;
  index: number;
  versionLabel: string;
  expanded: boolean;
  onToggle: () => void;
}) {
  // 全量库 2900+ 条，默认只渲染首款两行：一屏能扫条号，点开才铺全文
  const first = s.paragraphs[0] ?? '';
  const rest = s.paragraphs.slice(1);
  return (
    <li className="border-b border-line py-5">
      <div className="flex items-baseline gap-4">
        <span className="lm-mono w-6 shrink-0 text-right text-[12px] text-muted/70">
          {String(index + 1).padStart(2, '0')}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="font-display text-[17px] leading-snug font-semibold text-ink">
            {s.articleNo}
            {s.heading ? (
              <span className="ml-2 text-[13px] font-normal text-muted">{s.heading}</span>
            ) : null}
          </h3>

          <div className="mt-2.5 space-y-1.5">
            <p className={`text-sm leading-[1.8] text-ink-2 lm-prose ${expanded ? '' : 'line-clamp-2'}`}>
              {first}
            </p>
            {expanded
              ? rest.map((para, i) => (
                  <p key={i} className="text-sm leading-[1.8] text-ink-2 lm-prose">
                    {para}
                  </p>
                ))
              : null}
          </div>
          {rest.length > 0 ? (
            <button
              type="button"
              onClick={onToggle}
              className="lm-mono mt-1.5 text-[11px] text-muted underline decoration-line-strong underline-offset-2 hover:text-ink"
            >
              {expanded ? '收起' : `展开其余 ${rest.length} 款`}
            </button>
          ) : null}

          {s.issues.length > 0 ? (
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
          ) : null}

          <p className="lm-mono mt-2.5 text-[11px] text-muted">
            {s.lawName}
            {versionLabel ? ` · ${versionLabel}` : ''}
            {' · '}
            <a
              href={s.sourceUrl}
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

function CaseItem({
  c,
  index,
  articles,
}: {
  c: CaseEntry;
  index: number;
  articles: Map<string, string>;
}) {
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
            {c.statuteIds.map((id) => (
              <span
                key={id}
                className="border-b border-dashed border-line-strong pb-px text-[12px] text-ink-2"
              >
                {articles.get(id) ?? id}
              </span>
            ))}
            {c.sourceUrl ? (
              <a
                href={c.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="lm-mono text-[11px] text-muted underline decoration-line-strong underline-offset-2 hover:text-accent"
              >
                出处
              </a>
            ) : null}
          </p>
        </div>
      </div>
    </li>
  );
}

export function ReferenceView({ tab }: { tab: 'statute' | 'case' }) {
  const [issue, setIssue] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [builtin, setBuiltin] = useState<{ laws: number; statutes: number; cases: number } | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [visible, setVisible] = useState(80);

  // 内置规模来自 seed/law/manifest.json：条数写在数据里，界面不写死
  useEffect(() => {
    void fetchLibraryStats()
      .then(setBuiltin)
      .catch(() => setBuiltin({ laws: 0, statutes: 0, cases: 0 }));
  }, []);

  const data = useLiveQuery(
    async () => {
      const [statutes, cases, versions] = await Promise.all([
        listStatutes(),
        listCases(),
        db.lawVersions.toArray(),
      ]);
      const labels = new Map(versions.map((v) => [v.id, v.versionLabel]));
      return { statutes, cases, labels, index: buildIssueIndex(statutes, cases) };
    },
    [],
    null,
  );

  if (data === null) return <p className="py-8 text-center text-sm text-muted">读取法条库…</p>;

  const empty = data.statutes.length === 0 && data.cases.length === 0;

  if (empty) {
    return (
      <div className="border-t border-line py-10 text-center">
        <h2 className="text-base font-medium text-ink">法条库还是空的</h2>
        <p className="mx-auto mt-1.5 max-w-[46ch] text-sm leading-relaxed text-muted">
          内置 {builtin ? `${builtin.laws} 部法律、${builtin.statutes} 条条文` : '法律条文库'}，
          取自国家法律法规数据库的原件（逐字，未改写）。载入后可离线检索。
        </p>
        <button
          type="button"
          className={`${btn.primary} mt-4`}
          onClick={() => {
            void (async () => {
              try {
                setProgress('读取中…');
                const r = await loadLawLibrary((done, total) =>
                  setProgress(`载入 ${done} / ${total} 部…`),
                );
                setProgress(null);
                setMsg(
                  r.added > 0
                    ? `已写入 ${r.added} 条，库里现有 ${r.statutes} 条`
                    : `库里已是最新（${r.statutes} 条）`,
                );
              } catch (e) {
                setProgress(null);
                setMsg(`载入失败：${e instanceof Error ? e.message : String(e)}`);
              }
            })();
          }}
        >
          载入法条库
        </button>
        {progress ? <p className="lm-mono mt-2 text-[12px] text-muted">{progress}</p> : null}
        {msg ? <p className="mt-3 text-sm text-muted">{msg}</p> : null}
      </div>
    );
  }

  // 指导案例的关键词有上百个一次性标签，索引只留命中 >=2 的，否则右栏变成一堆 1
  const indexRows = data.index.filter((row) => row.statutes + row.cases >= 2);
  const articles = new Map(data.statutes.map((s) => [s.id, s.articleNo]));
  const statutes = data.statutes.filter((s) => !issue || s.issues.includes(issue));
  const cases = data.cases.filter((c) => !issue || c.issues.includes(issue));
  const shownStatutes = statutes.slice(0, visible);
  const listEmpty = tab === 'statute' ? statutes.length === 0 : cases.length === 0;

  return (
    <div className="grid gap-x-8 xl:grid-cols-[minmax(0,1fr)_196px]">
      <div className="min-w-0">
        <SourceNotice>
          {tab === 'statute'
            ? '条文逐字复制自政府公开页，每条底部可跳原文。修订时新增版本，不改旧行。'
            : '案例只收录公开报道过的确定案件；案号未核验的条目不写案号，避免看起来像已核实的判决。'}
        </SourceNotice>

        <div className="mb-4 flex flex-wrap items-center gap-1.5 xl:hidden">
          {indexRows.map((row) => (
            <IssueButton
              key={row.issue}
              row={row}
              variant="chip"
              active={issue === row.issue}
              onClick={() => setIssue((cur) => (cur === row.issue ? null : row.issue))}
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

        {listEmpty ? (
          <p className="border-t border-line py-8 text-center text-sm text-muted">
            这个争点下暂无{tab === 'statute' ? '条文' : '案例'}。
          </p>
        ) : (
          <ul className="border-t border-line">
            {tab === 'statute'
              ? shownStatutes.map((s, i) => (
                  <StatuteItem
                    key={s.id}
                    s={s}
                    index={i}
                    versionLabel={data.labels.get(s.lawVersionId) ?? ''}
                    expanded={expanded.has(s.id)}
                    onToggle={() =>
                      setExpanded((prev) => {
                        const next = new Set(prev);
                        if (next.has(s.id)) next.delete(s.id);
                        else next.add(s.id);
                        return next;
                      })
                    }
                  />
                ))
              : cases.map((c, i) => (
                  <CaseItem key={c.id} c={c} index={i} articles={articles} />
                ))}
          </ul>
        )}

        {tab === 'statute' && statutes.length > shownStatutes.length ? (
          <p className="mt-3 flex items-center justify-between text-[12.5px] text-muted">
            <span className="lm-mono">
              已显示 {shownStatutes.length} / {statutes.length} 条
            </span>
            <button
              type="button"
              onClick={() => setVisible((v) => v + 200)}
              className="underline decoration-line-strong underline-offset-2 hover:text-ink"
            >
              再显示 200 条
            </button>
          </p>
        ) : null}

        {builtin && (builtin.statutes > data.statutes.length || builtin.cases > data.cases.length) ? (
          <p className="mt-4 flex flex-wrap items-center gap-3 text-[12.5px] text-muted">
            <span className="lm-mono">
              本机 {data.statutes.length} / 内置 {builtin.statutes} 条 · 案例 {data.cases.length} /{' '}
              {builtin.cases}
            </span>
            <button
              type="button"
              onClick={() => {
                void (async () => {
                  const r = await loadLawLibrary();
                  setMsg(r.added > 0 ? `已补齐 ${r.added} 条` : '已是最新');
                })();
              }}
              className="underline decoration-line-strong underline-offset-2 hover:text-ink"
            >
              补齐内置法条
            </button>
            {msg ? <span>{msg}</span> : null}
          </p>
        ) : null}
      </div>

      <aside className="hidden xl:block">
        <h2 className="lm-mono border-b border-line pb-2 text-[10.5px] tracking-[0.1em] text-muted">
          争点
        </h2>
        <ul>
          {indexRows.map((row) => (
            <li key={row.issue}>
              <IssueButton
                row={row}
                active={issue === row.issue}
                onClick={() => setIssue((cur) => (cur === row.issue ? null : row.issue))}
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
