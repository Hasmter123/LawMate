import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';

import { Chips, SearchField, Sheet } from '@/components/kit';
import { btn } from '@/components/ui';
import { listStatutes, loadLawLibrary } from '@/db/repos/law';
import { buildStatuteLawFilters, filterStatutes } from '@/domain/statuteSearch';
import type { Statute } from '@/schemas';

const PAGE_SIZE = 30;

interface StatuteDrawerProps {
  open: boolean;
  onClose: () => void;
  /** 点击题干/解析中的法条引用时预选法域（如「民法典」「刑法」「行政」）。 */
  initialLaw?: string;
  /** 点击法条引用时预填条号或关键词（如「172」）。 */
  initialQuery?: string;
}

/**
 * 考场法典速查抽屉（只读浮层）。
 * 直接复用本地 IndexedDB 法条数据与纯函数 filterStatutes，不触发路由跳转；
 * 关闭后原地保留刷题页的作答内容与计时器状态。
 */
export function StatuteDrawer({
  open,
  onClose,
  initialLaw,
  initialQuery,
}: StatuteDrawerProps) {
  const [law, setLaw] = useState<string>(initialLaw ?? '全部');
  const [query, setQuery] = useState(initialQuery ?? '');
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (initialLaw !== undefined) setLaw(initialLaw);
    if (initialQuery !== undefined) setQuery(initialQuery);
  }, [open, initialLaw, initialQuery]);

  const statutes = useLiveQuery(
    () => (open ? listStatutes() : Promise.resolve([] as Statute[])),
    [open],
    [] as Statute[],
  );

  useEffect(() => {
    setVisible(PAGE_SIZE);
  }, [law, query]);

  const filterOptions = useMemo(
    () => buildStatuteLawFilters(statutes).map((l) => ({ value: l, label: l })),
    [statutes],
  );

  const filtered = useMemo(
    () => filterStatutes(statutes, { law, query }),
    [statutes, law, query],
  );

  async function handleLoadLibrary() {
    setLoading(true);
    setLoadError(null);
    try {
      await loadLawLibrary();
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="考场法典速查">
      <div className="space-y-3 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder="输入法典名、条号或关键词（如：民法典 311 / 善意取得）"
        />
        <Chips label="按法典筛选" value={law} onChange={setLaw} options={filterOptions} />

        {statutes.length === 0 ? (
          <div className="rounded-ctl border border-line bg-surface px-4 py-6 text-center text-xs text-muted">
            <p>本机尚未载入内置法条库。</p>
            <button
              type="button"
              disabled={loading}
              onClick={() => void handleLoadLibrary()}
              className={`${btn.outline} mt-3`}
            >
              {loading ? '正在载入法条库…' : '立即载入内置法条库'}
            </button>
            {loadError ? <p className="mt-2 text-bad">{loadError}</p> : null}
          </div>
        ) : (
          <>
            <p className="text-[11.5px] text-muted tabular-nums">
              共匹配 {filtered.length} 条（只读速查，关闭后保留当前作答与计时）
            </p>
            {filtered.length === 0 ? (
              <p className="py-8 text-center text-xs text-muted">
                没有找到匹配的法条，换个条号或关键词试试。
              </p>
            ) : (
              <ul className="divide-y divide-line border-t border-b border-line">
                {filtered.slice(0, visible).map((s) => (
                  <li key={s.id} className="py-3 text-xs">
                    <div className="mb-1 flex flex-wrap items-baseline gap-1.5">
                      <span className="font-medium text-accent">{s.lawName}</span>
                      <span className="font-mono text-ink-2">{s.articleNo}</span>
                      {s.heading ? <span className="text-muted">· {s.heading}</span> : null}
                    </div>
                    <div className="space-y-1 leading-relaxed text-ink">
                      {s.paragraphs.map((p, idx) => (
                        <p key={idx} className="whitespace-pre-wrap">
                          {p}
                        </p>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {filtered.length > visible ? (
              <button
                type="button"
                onClick={() => setVisible((n) => n + PAGE_SIZE)}
                className={`${btn.outline} w-full py-2 text-xs`}
              >
                加载更多（还有 {filtered.length - visible} 条）
              </button>
            ) : null}
          </>
        )}
      </div>
    </Sheet>
  );
}
