/**
 * 法典：法条速查 + 指导案例。
 *
 * 两件事共用一个页面，因为它们回答的是同一种问题——"这条规则长什么样"。
 * 分段控件切换，搜索与科目筛选对两者都生效。
 *
 * 法条卡默认只渲染前 40 条：库里 2900 多条一次性铺开，滚动会卡；
 * 搜索/筛选变了就回到 40 条，否则筛完还停在"加载更多"的位置很怪。
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { Icon } from '@/components/Icon';
import { Badge } from '@/components/Badge';
import { StandardDrawer } from '@/components/codex/StandardDrawer';
import { StatuteText } from '@/components/codex/StatuteText';
import {
  Button,
  Card,
  Chips,
  EmptyState,
  PageHead,
  SearchField,
  Segmented,
  Sheet,
  SubjectPill,
} from '@/components/kit';
import { db } from '@/db/db';
import { fetchLibraryStats, listStatutes, loadLawLibrary, type LibraryStats } from '@/db/repos/law';
import {
  buildCaseFilters,
  buildStatuteLawFilters,
  buildSubLawFilters,
  filterStatutes,
  matchesCaseFilter,
} from '@/domain/statuteSearch';
import type { CaseEntry, KnowledgeStandard, Statute } from '@/schemas';
import { createCardFromCase, createCardFromStatute } from '@/useCases/review';
import { SUBJECT_LABELS } from '@shared/constants';

const PAGE = 40;

/** 挖空开关只记本机：是阅读习惯，不进题库与设置快照。 */
const CLOZE_KEY = 'lawmate.cloze';

type Tab = 'statutes' | 'cases' | 'standards';

/**
 * 从裁判要旨里取「一句话规则」：取第一个句号前的部分（没有句号就整段），
 * 再压到 60 字内。要旨原文不改，详情弹层里仍然是全文。
 */
function ruleOf(holding: string): string {
  const first = holding.split('。')[0]?.trim() || holding.trim();
  return first.length > 60 ? `${first.slice(0, 60)}…` : first;
}

export default function Codex() {
  const [params, setParams] = useSearchParams();
  const rawTab = params.get('tab');
  const tab: Tab =
    rawTab === 'cases' ? 'cases' : rawTab === 'standards' ? 'standards' : 'statutes';
  const [query, setQuery] = useState('');
  const [law, setLaw] = useState<string>('全部');
  const [subLaw, setSubLaw] = useState<string>('全部');
  const [caseFilter, setCaseFilter] = useState<string>('全部');
  const [standardTopic, setStandardTopic] = useState<string>('全部');
  const [visible, setVisible] = useState(PAGE);
  const [openCase, setOpenCase] = useState<CaseEntry | null>(null);
  const [openStandard, setOpenStandard] = useState<KnowledgeStandard | null>(null);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [cloze, setCloze] = useState(() => localStorage.getItem(CLOZE_KEY) === '1');
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2400);
    return () => window.clearTimeout(t);
  }, [toast]);

  async function handleSaveCaseCard(entry: CaseEntry) {
    const res = await createCardFromCase(entry);
    setToast(res.created ? '已将裁判要旨存入 SM-2 记忆卡' : '该案例已在记忆卡库中');
  }

  // 用 repos 里的顺序（单行本序 + 条号按数字），不要自己 localeCompare：
  // 中文数字按字典序排会把「第八十八条」排在「第八十二条」前面
  const statutes = useLiveQuery(() => listStatutes(), [], [] as Statute[]);
  const cases = useLiveQuery(() => db.cases.toArray(), [], [] as CaseEntry[]);
  const standards = useLiveQuery(
    () => db.knowledge_standards.toArray(),
    [],
    [] as KnowledgeStandard[],
  );
  const [builtin, setBuiltin] = useState<LibraryStats | null>(null);

  useEffect(() => {
    fetchLibraryStats().then(setBuiltin).catch(() => setBuiltin(null));
  }, []);

  // 顶栏的放大镜带 ?focus=search 过来：直接聚焦输入框，少一次点击
  useEffect(() => {
    if (params.get('focus') !== 'search') return;
    const input = document.querySelector<HTMLInputElement>('.lm-input');
    input?.focus();
  }, [params]);

  const statuteFilters = useMemo(() => buildStatuteLawFilters(statutes), [statutes]);
  const caseFilters = useMemo(() => buildCaseFilters(cases), [cases]);

  const effectiveLaw = statuteFilters.includes(law) ? law : '全部';
  const subLawFilters = useMemo(
    () => buildSubLawFilters(statutes, effectiveLaw),
    [statutes, effectiveLaw],
  );
  const effectiveSubLaw = subLawFilters.includes(subLaw) ? subLaw : '全部';
  const activeStatuteFilter = effectiveSubLaw !== '全部' ? effectiveSubLaw : effectiveLaw;
  const effectiveCaseFilter = caseFilters.includes(caseFilter) ? caseFilter : '全部';

  const q = query.trim().toLowerCase();
  const filteredStatutes = useMemo(
    () => filterStatutes(statutes, { law: activeStatuteFilter, query }),
    [statutes, activeStatuteFilter, query],
  );

  const filteredCases = useMemo(() => {
    return cases
      .filter((c) => matchesCaseFilter(c, effectiveCaseFilter))
      .filter((c) => {
        if (!q) return true;
        return (
          c.title.toLowerCase().includes(q) ||
          c.holding.toLowerCase().includes(q) ||
          c.caseNo.includes(query.trim())
        );
      })
      .sort((a, b) => b.year - a.year);
  }, [cases, effectiveCaseFilter, q, query]);

  const standardTopics = useMemo(() => {
    const set = new Set<string>();
    for (const s of standards) {
      if (s.status === 'active') set.add(s.topic);
    }
    return ['全部', ...set];
  }, [standards]);

  const filteredStandards = useMemo(() => {
    return standards
      .filter((s) => s.status === 'active')
      .filter((s) => (standardTopic === '全部' ? true : s.topic === standardTopic))
      .filter((s) => {
        if (!q) return true;
        return (
          s.title.toLowerCase().includes(q) ||
          s.topic.toLowerCase().includes(q) ||
          s.canonicalRule.toLowerCase().includes(q) ||
          s.tags.some((t) => t.toLowerCase().includes(q)) ||
          s.statutoryBasis.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.id.localeCompare(b.id));
  }, [standards, standardTopic, q]);

  // 换了筛选条件就回到第一屏，否则用户会停在上一轮"加载更多"的长列表末尾
  useEffect(() => {
    setVisible(PAGE);
  }, [effectiveLaw, effectiveSubLaw, q]);

  function toggleCloze() {
    const next = !cloze;
    localStorage.setItem(CLOZE_KEY, next ? '1' : '0');
    setCloze(next);
  }

  async function loadLibrary() {
    setLoading(true);
    try {
      const res = await loadLawLibrary((done, total) => setProgress({ done, total }));
      setProgress(null);
      setToast(res.added > 0 ? `已补齐 ${res.added} 条新法条/案例` : '本地法典已是最新');
    } finally {
      setLoading(false);
    }
  }

  const libraryEmpty = tab !== 'standards' && statutes.length === 0 && cases.length === 0;
  const missingStatutes = builtin ? Math.max(0, builtin.statutes - statutes.length) : 0;
  const missingCases = builtin ? Math.max(0, builtin.cases - cases.length) : 0;
  const hasLibraryUpdates = !libraryEmpty && tab !== 'standards' && (missingStatutes > 0 || missingCases > 0);

  function handleJumpStatute(statuteId: string) {
    const matched = statutes.find((s) => s.id === statuteId);
    setOpenStandard(null);
    setParams({}, { replace: true });
    if (matched) {
      setLaw('全部');
      setQuery(matched.articleNo);
    } else {
      setToast(`本地法典未找到 ${statuteId}，请先载入/补齐法条库`);
    }
  }

  return (
    <div className="space-y-3.5 lm-fade-in">
      <PageHead
        title="法典与案例"
        actions={
          <Segmented<Tab>
            label="法条、案例或标准"
            value={tab}
            onChange={(next) =>
              setParams(next === 'statutes' ? {} : { tab: next }, { replace: true })
            }
            options={[
              { value: 'statutes', label: '法条' },
              { value: 'cases', label: '案例' },
              { value: 'standards', label: '标准' },
            ]}
          />
        }
      />

      {libraryEmpty ? (
        <EmptyState
          icon="scale"
          title="法条库还没载入"
          body={
            builtin
              ? `${builtin.statutes} 条条文 · ${builtin.cases} 个案例（离线可用）`
              : '随应用打包，离线可用'
          }
          action={
            <Button onClick={loadLibrary} disabled={loading}>
              {loading
                ? progress
                  ? `载入中 ${progress.done}/${progress.total}`
                  : '载入中…'
                : '载入法条库'}
            </Button>
          }
        />
      ) : (
        <>
          {hasLibraryUpdates && builtin ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-accent/35 bg-accent-soft/60 px-3 py-2.5 text-[13px]">
              <div className="min-w-0 flex-1 leading-[1.5] text-ink">
                <span className="font-semibold">发现新入库法典</span>
                <span className="ml-1.5 text-ink-2">
                  还有 {missingStatutes} 条新法条未载入（内置共 {builtin.laws} 部 / {builtin.statutes} 条）
                </span>
              </div>
              <button
                type="button"
                disabled={loading}
                onClick={() => void loadLibrary()}
                className="inline-flex min-h-[48px] min-w-[48px] shrink-0 items-center justify-center whitespace-nowrap rounded-ctl bg-accent px-3.5 text-[13px] font-medium text-on-accent disabled:opacity-50"
              >
                {loading
                  ? progress
                    ? `补齐中 ${progress.done}/${progress.total}`
                    : '补齐中…'
                  : '补齐法条'}
              </button>
            </div>
          ) : null}

          <SearchField
            value={query}
            onChange={setQuery}
            placeholder={
              tab === 'statutes'
                ? '搜条号或关键词（如：第二十条、正当防卫）'
                : tab === 'cases'
                  ? '搜案例名称、案号或争点'
                  : '搜标准卡标题、专题、法条或通说规则'
            }
          />
          {tab === 'statutes' ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <Chips
                    label="按主流学科筛选"
                    value={effectiveLaw}
                    onChange={(next) => {
                      setLaw(next);
                      setSubLaw('全部');
                    }}
                    options={statuteFilters.map((f) => ({ value: f, label: f }))}
                  />
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={cloze}
                  onClick={toggleCloze}
                  className={`inline-flex h-10 shrink-0 items-center rounded-full border px-3.5 text-[12px] font-medium transition-colors ${
                    cloze
                      ? 'border-accent bg-accent text-on-accent'
                      : 'border-line bg-card text-muted'
                  }`}
                >
                  挖空背诵
                </button>
              </div>
              {subLawFilters.length > 0 ? (
                <Chips
                  label={`按${effectiveLaw}单行法细分`}
                  value={effectiveSubLaw}
                  onChange={setSubLaw}
                  options={subLawFilters.map((f) => ({
                    value: f,
                    label: f === '全部' ? `全部${effectiveLaw}` : f,
                  }))}
                />
              ) : null}
            </div>
          ) : tab === 'cases' ? (
            <Chips
              label="按领域筛选"
              value={effectiveCaseFilter}
              onChange={setCaseFilter}
              options={caseFilters.map((f) => ({ value: f, label: f }))}
            />
          ) : standardTopics.length > 1 ? (
            <Chips
              label="按专题筛选"
              value={standardTopic}
              onChange={setStandardTopic}
              options={standardTopics.map((t) => ({ value: t, label: t }))}
            />
          ) : null}

          <p className="text-[11.5px] text-faint">
            {tab === 'statutes'
              ? `${filteredStatutes.length} 条`
              : tab === 'cases'
                ? `${filteredCases.length} 个案例`
                : `${filteredStandards.length} 张知识标准卡`}
            {q ? ` · 「${query.trim()}」` : ''}
          </p>

          {tab === 'statutes' ? (
            <div className="space-y-3">
              {filteredStatutes.slice(0, visible).map((s) => (
                <StatuteCard
                  key={s.id}
                  statute={s}
                  cloze={cloze}
                  onNotify={setToast}
                />
              ))}
              {filteredStatutes.length === 0 ? (
                <Card className="px-4 py-8 text-center text-[12.5px] text-muted">
                  没找到匹配的条文，试试「正当防卫」「311」这种更短的词
                </Card>
              ) : null}
              {filteredStatutes.length > visible ? (
                <Button
                  variant="ghost"
                  className="w-full"
                  onClick={() => setVisible((v) => v + PAGE)}
                >
                  还有 {filteredStatutes.length - visible} 条，继续加载
                </Button>
              ) : null}
            </div>
          ) : tab === 'cases' ? (
            <div className="space-y-3">
              {filteredCases.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setOpenCase(c)}
                  className="lm-card block w-full p-4 text-left transition-colors hover:border-accent/40"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <SubjectPill name={c.issues[0]?.split('/')[0] ?? '案例'} />
                      <span className="text-[11.5px] font-medium text-muted lm-mono">
                        {c.caseNo || `${c.year} 年`}
                      </span>
                    </div>
                    <span className="text-[11px] text-faint">{c.issues.slice(0, 2).join(' · ')}</span>
                  </div>
                  <h3 className="mt-1.5 font-display text-[15px] leading-snug font-bold text-ink">
                    {c.title}
                  </h3>
                  <p className="lm-prose mt-1.5 border-l-2 border-accent/40 pl-2 text-[12.5px] leading-relaxed text-ink-2">
                    裁判规则：{ruleOf(c.holding)}
                  </p>
                  <div className="mt-2 flex items-center justify-between border-t border-surface-2 pt-2 text-[11px]">
                    <span className="truncate text-faint">{c.court}</span>
                    <span className="shrink-0 font-medium text-accent">查看裁判要旨 →</span>
                  </div>
                </button>
              ))}
              {filteredCases.length === 0 ? (
                <Card className="px-4 py-8 text-center text-[12.5px] text-muted">
                  没找到匹配的案例
                </Card>
              ) : null}
            </div>
          ) : (
            <div className="space-y-2" data-testid="codex-standards-list">
              {filteredStandards.map((std) => (
                <button
                  key={std.id}
                  type="button"
                  onClick={() => setOpenStandard(std)}
                  className="lm-card block w-full px-3 py-2.5 text-left transition-colors duration-[180ms] hover:border-accent/40"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <SubjectPill name={SUBJECT_LABELS[std.subjectId] ?? std.subjectId} />
                      <span className="text-[11.5px] text-muted">{std.topic}</span>
                    </div>
                    <div className="flex items-center gap-1">
                      {std.alternativeViews.length > 0 ? (
                        <Badge tone="warn">争议 {std.alternativeViews.length}</Badge>
                      ) : null}
                      {std.flashcardSeed ? <Badge tone="accent">可制卡</Badge> : null}
                    </div>
                  </div>
                  <h3 className="mt-1.5 font-display text-[15px] leading-snug font-bold text-ink">
                    {std.title}
                  </h3>
                  <p className="mt-1 line-clamp-2 text-[14px] leading-[1.6] text-ink-2">
                    {std.canonicalRule}
                  </p>
                </button>
              ))}
              {filteredStandards.length === 0 ? (
                <Card className="px-4 py-8 text-center text-[13px] text-muted">
                  {standards.length === 0
                    ? '尚未导入知识标准包；可在「刷题 → 导入」中导入 PC 端生成的 standard-pack.json。'
                    : '没有匹配的知识标准卡，试试更短的关键词。'}
                </Card>
              ) : null}
            </div>
          )}
        </>
      )}

      <Sheet
        open={openCase !== null}
        onClose={() => setOpenCase(null)}
        title="案例"
        footer={
          <div className="flex gap-2">
            {openCase ? (
              <Button
                variant="ghost"
                className="flex-1"
                onClick={() => void handleSaveCaseCard(openCase)}
              >
                存入记忆卡
              </Button>
            ) : null}
            {openCase?.sourceUrl ? (
              <a
                href={openCase.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="flex-1 rounded-ctl border border-line-strong bg-card px-3 py-2 text-center text-[13px] font-medium text-ink"
              >
                打开原文出处
              </a>
            ) : null}
            <Button className="flex-1" onClick={() => setOpenCase(null)}>
              关闭
            </Button>
          </div>
        }
      >
        {openCase ? (
          <div className="space-y-4">
            <div>
              <div className="flex items-center gap-2">
                <SubjectPill name={openCase.issues[0]?.split('/')[0] ?? '案例'} />
                <span className="text-[11.5px] text-muted lm-mono">
                  {openCase.caseNo || `${openCase.year} 年`}
                </span>
              </div>
              <h2 className="mt-2 font-display text-[17px] leading-snug font-bold text-ink">
                {openCase.title}
              </h2>
              <p className="mt-1 text-[12px] text-muted">审理法院：{openCase.court || '未标注'}</p>
            </div>

            {openCase.issues.length > 0 ? (
              <div className="rounded-xl border border-line bg-card p-3.5">
                <div className="text-[12px] font-bold text-accent">关键词</div>
                <p className="mt-1 text-[13px] leading-relaxed text-ink">
                  {openCase.issues.join(' · ')}
                </p>
              </div>
            ) : null}

            <div className="rounded-xl border border-accent/25 bg-accent-soft/60 p-3.5">
              <div className="text-[12px] font-bold text-accent">裁判要旨</div>
              <p className="lm-prose mt-1 text-[13px] leading-relaxed text-ink">{openCase.holding}</p>
            </div>

            {openCase.statuteIds.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {openCase.statuteIds.slice(0, 8).map((id) => (
                  <span
                    key={id}
                    className="rounded-lg border border-line-strong bg-card px-2.5 py-1 text-[11.5px] text-ink-2 lm-mono"
                  >
                    {id.replace('st-', '').replace(/-/g, ' ')}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </Sheet>

      <StandardDrawer
        standard={openStandard}
        onClose={() => setOpenStandard(null)}
        onNotify={setToast}
        onJumpStatute={handleJumpStatute}
      />

      {toast ? (
        <p className="lm-toast" role="status">
          {toast}
        </p>
      ) : null}
    </div>
  );
}

function StatuteCard({
  statute,
  cloze,
  onNotify,
}: {
  statute: Statute;
  cloze: boolean;
  onNotify: (msg: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const [savingCard, setSavingCard] = useState(false);

  async function onCopy() {
    try {
      await navigator.clipboard.writeText(`${statute.articleNo} ${statute.heading}\n${statute.paragraphs.join('\n')}`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      /* 剪贴板不可用（非安全上下文）时静默失败，不弹提示打断阅读 */
    }
  }

  async function onSaveCard() {
    if (savingCard) return;
    setSavingCard(true);
    try {
      const res = await createCardFromStatute(statute);
      onNotify(res.created ? `已将${statute.articleNo}存入 SM-2 记忆卡` : `${statute.articleNo}已在记忆卡库中`);
    } finally {
      setSavingCard(false);
    }
  }

  return (
    <Card className="space-y-2.5 p-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <SubjectPill name={statute.lawName.replace('中华人民共和国', '')} />
          <span className="text-[12px] font-semibold text-ink lm-mono">{statute.articleNo}</span>
        </div>
      </div>
      {statute.heading ? (
        <h3 className="font-display text-[15px] leading-snug font-bold text-ink">{statute.heading}</h3>
      ) : null}
      <StatuteText paragraphs={statute.paragraphs} cloze={cloze} />
      {statute.issues.length > 0 ? (
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {statute.issues.slice(0, 4).map((i) => (
            <span
              key={i}
              className="rounded-md border border-line bg-paper px-2 py-0.5 text-[11px] text-muted"
            >
              {i}
            </span>
          ))}
        </div>
      ) : null}
      <div className="flex items-center justify-between border-t border-surface-2 pt-2">
        <a
          href={statute.sourceUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-[11.5px] text-muted hover:text-accent"
        >
          原文
          <Icon name="arrowRight" className="h-3 w-3" />
        </a>
        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={savingCard}
            onClick={() => void onSaveCard()}
            className="text-[11.5px] font-medium text-accent hover:underline disabled:opacity-50"
          >
            {savingCard ? '存入中…' : '存入记忆卡'}
          </button>
          <button
            type="button"
            onClick={onCopy}
            className="text-[11.5px] text-muted hover:text-accent"
          >
            {copied ? '已复制' : '复制条文'}
          </button>
        </div>
      </div>
    </Card>
  );
}
