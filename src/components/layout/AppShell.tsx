/**
 * 应用外壳（替代旧 AppLayout）：手机顶栏 + 内容 + 五格底栏；桌面换成左侧栏。
 *
 * 顶栏只放三件事：品牌、全局搜索、导入。其余入口都在底栏，
 * 顶栏再塞图标就会变成"工具栏"，手机上一行放不下还得挤小字号。
 *
 * 安全区：Android 原生壳里 WebView 铺到状态栏底下，`body` 已让出
 * env(safe-area-inset-top)；底栏这里补 env(safe-area-inset-bottom) 让出手势条。
 */

import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';

import markUrl from '@/assets/fayan-mark.png';
import { Icon } from '@/components/Icon';
import { ImportLauncher } from '@/components/import/ImportLauncher';
import { useOpenImport } from '@/components/import/importContext';
import { db } from '@/db/db';
import { getSettings, updateSettings } from '@/db/repos/settings';
import {
  applySurfaceMode,
  applyTheme,
  getSurfaceMode,
  resolveTheme,
  SURFACE_CHANGE_EVENT,
  type SurfaceMode,
} from '@/lib/theme';
import { MOBILE_PRIMARY_ITEMS, SECONDARY_ITEMS } from '@/navigation';
import { APP_VERSION } from '@shared/constants';

/**
 * 品牌标记：与桌面/启动器同一枚印章图标（src/assets/fayan-mark.png 由 public/icons 同一张母图生成）。
 * 以前是"绛红方块 + 法字"的 CSS 版本，换真图标后不再依赖字体渲染，任何设备上都长一样。
 */
function BrandMark({ className = '' }: { className?: string }) {
  return (
    <img
      src={markUrl}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={`h-7 w-7 shrink-0 rounded-md object-cover ${className}`}
    />
  );
}

const sideNavClass = (isActive: boolean): string =>
  `group relative flex items-center gap-2.5 rounded-ctl px-3 py-2 text-[13.5px] transition-all duration-[180ms] ${
    isActive
      ? 'bg-accent-soft/90 font-semibold text-accent shadow-[inset_0_1px_0_rgba(255,255,255,0.4)]'
      : 'text-ink-2 hover:bg-surface-2/80 hover:text-ink'
  }`;

const tabClass = (isActive: boolean): string =>
  `lm-press relative flex flex-1 flex-col items-center gap-0.5 rounded-xl py-1.5 text-[11px] transition-colors ${
    isActive ? 'bg-accent-soft/70 font-semibold text-accent' : 'font-medium text-faint'
  }`;

export default function AppShell() {
  return (
    <ImportLauncher>
      <ShellBody />
    </ImportLauncher>
  );
}

function ShellBody() {
  const location = useLocation();
  const navigate = useNavigate();
  const openImport = useOpenImport();
  const [surface, setSurface] = useState<SurfaceMode>(() => getSurfaceMode());
  const settings = useLiveQuery(() => getSettings(), []);
  const resolvedTheme = resolveTheme(settings?.theme ?? 'system');

  useEffect(() => {
    const onSurfaceChange = (e: Event) => {
      const next = (e as CustomEvent<SurfaceMode>).detail;
      if (next === 'glass' || next === 'paper') setSurface(next);
    };
    window.addEventListener(SURFACE_CHANGE_EVENT, onSurfaceChange);
    return () => window.removeEventListener(SURFACE_CHANGE_EVENT, onSurfaceChange);
  }, []);

  // PC 桌面端全局 Ctrl+K / Cmd+K 快捷直达法典搜索
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        navigate('/knowledge?focus=search');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [navigate]);

  async function toggleDesktopTheme() {
    const next = resolvedTheme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    await updateSettings({ theme: next });
  }

  function toggleDesktopSurface() {
    const next: SurfaceMode = surface === 'glass' ? 'paper' : 'glass';
    setSurface(applySurfaceMode(next));
  }

  // 答题页要专注：不显示任何导航，避免误触离开而丢掉作答。
  const isFocusMode = location.pathname.startsWith('/practice/session/');

  // 复习角标：到期卡片 + 待攻克错题（非专注态下实时更新，极轻查询）
  const reviewPending = useLiveQuery(
    async () => {
      if (isFocusMode) return 0;
      const now = Date.now();
      const [dueCards, openWrongs] = await Promise.all([
        db.cards.filter((c) => c.state !== 'suspended' && c.dueAt <= now).count(),
        db.wrongItems.where('status').equals('open').count(),
      ]);
      return dueCards + openWrongs;
    },
    [isFocusMode],
    0,
  );
  const badgeText = reviewPending > 99 ? '99+' : reviewPending > 0 ? String(reviewPending) : '';

  if (isFocusMode) {
    return (
      <div className="min-h-full">
        <Outlet />
      </div>
    );
  }

  return (
    <div className="min-h-full md:grid md:grid-cols-[248px_1fr]">
      <a
        href="#main"
        className="sr-only rounded-ctl bg-card px-3 py-2 text-sm focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50 focus:shadow-pop"
      >
        跳到主要内容
      </a>

      {/* PC 桌面端固定磨砂侧栏 */}
      <aside className="lm-glass-sidebar hidden border-r border-line bg-paper md:sticky md:top-0 md:flex md:h-screen md:flex-col">
        <div className="flex items-center gap-3 px-4 pt-5 pb-4">
          <BrandMark className="h-8 w-8 rounded-lg shadow-sm" />
          <div className="min-w-0">
            <p className="font-display text-[17px] leading-tight font-bold tracking-[0.02em] text-ink">
              法研
            </p>
            <p className="mt-0.5 text-[11px] leading-tight text-faint">法学工作台 · 本地优先</p>
          </div>
        </div>

        {/* 桌面端快捷操作：全局搜索 (Ctrl+K) + 导入 */}
        <div className="space-y-1.5 px-3 pb-3">
          <button
            type="button"
            onClick={() => navigate('/knowledge?focus=search')}
            className="flex w-full items-center gap-2 rounded-ctl border border-line bg-card/80 px-3 py-2 text-[12.5px] text-muted transition-colors hover:border-line-strong hover:text-ink"
          >
            <Icon name="search" className="h-3.5 w-3.5 shrink-0" />
            <span className="flex-1 text-left">搜索法条与标准…</span>
            <kbd className="rounded border border-line bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-faint">
              Ctrl K
            </kbd>
          </button>
          <button
            type="button"
            onClick={openImport}
            className="flex w-full items-center justify-center gap-1.5 rounded-ctl border border-accent/30 bg-accent-soft/75 px-3 py-2 text-[12.5px] font-medium text-accent transition-colors hover:border-accent/55 hover:bg-accent-soft"
          >
            <Icon name="upload" className="h-3.5 w-3.5 shrink-0" />
            <span>导入题库 / 标准包</span>
          </button>
        </div>

        <nav className="flex-1 space-y-4 overflow-y-auto px-3 py-1" aria-label="主导航">
          <div className="space-y-1">
            <p className="px-3 pb-1 text-[11px] font-medium text-faint">学习空间</p>
            {MOBILE_PRIMARY_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) => sideNavClass(isActive)}
              >
                {({ isActive }) => (
                  <>
                    {isActive ? (
                      <span
                        aria-hidden="true"
                        className="absolute left-0 h-4 w-[3px] rounded-r-full bg-accent"
                      />
                    ) : null}
                    <Icon name={item.icon} className="h-[17px] w-[17px]" />
                    <span className="flex-1">{item.label}</span>
                    {item.to === '/review' && badgeText ? (
                      <span className="rounded-full bg-accent px-1.5 py-0.5 text-[10px] leading-none font-semibold text-on-accent tabular-nums">
                        {badgeText}
                      </span>
                    ) : null}
                  </>
                )}
              </NavLink>
            ))}
          </div>

          <div className="space-y-1">
            <p className="px-3 pb-1 text-[11px] font-medium text-faint">工具与系统</p>
            {SECONDARY_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) => sideNavClass(isActive)}
              >
                {({ isActive }) => (
                  <>
                    {isActive ? (
                      <span
                        aria-hidden="true"
                        className="absolute left-0 h-4 w-[3px] rounded-r-full bg-accent"
                      />
                    ) : null}
                    <Icon name={item.icon} className="h-[17px] w-[17px]" />
                    <span className="flex-1">{item.label}</span>
                  </>
                )}
              </NavLink>
            ))}
          </div>
        </nav>

        {/* 桌面端质感与明暗一键切换 */}
        <div className="space-y-2 border-t border-line px-3 py-3">
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={toggleDesktopSurface}
              className="rounded-ctl border border-line bg-card/80 px-2.5 py-1.5 text-[12px] font-medium text-ink-2 transition-colors hover:border-accent/40 hover:text-ink"
              title="切换界面材质：液态玻璃 / 经典宣纸"
            >
              {surface === 'glass' ? '✦ 液态玻璃' : '▢ 经典宣纸'}
            </button>
            <button
              type="button"
              onClick={() => void toggleDesktopTheme()}
              className="rounded-ctl border border-line bg-card/80 px-2.5 py-1.5 text-[12px] font-medium text-ink-2 transition-colors hover:border-accent/40 hover:text-ink"
              title="切换深色 / 浅色外观"
            >
              {resolvedTheme === 'dark' ? '☾ 夜间模式' : '☀ 日间模式'}
            </button>
          </div>
          <p className="px-1 text-[10.5px] leading-relaxed text-faint lm-mono">
            v{APP_VERSION} · 数据只存在这台设备
          </p>
        </div>
      </aside>

      <div className="flex min-h-full flex-col">
        {/* 手机顶栏：品牌 + 搜索 + 导入。高度 44px，对齐系统导航条 */}
        <header className="sticky top-0 z-20 flex h-11 items-center justify-between border-b border-line bg-paper/95 px-4 backdrop-blur-md md:hidden">
          <span className="flex items-center gap-2.5">
            <BrandMark />
            <span className="font-display text-[17px] font-bold tracking-tight">法研</span>
          </span>
          <span className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => navigate('/knowledge?focus=search')}
              aria-label="全局检索法条与案例"
              className="flex h-9 w-9 items-center justify-center rounded-lg text-ink-2 hover:bg-surface-2"
            >
              <Icon name="search" className="h-[18px] w-[18px]" />
            </button>
            <button
              type="button"
              onClick={openImport}
              aria-label="导入题库"
              className="flex h-9 w-9 items-center justify-center rounded-lg text-ink-2 hover:bg-surface-2"
            >
              <Icon name="upload" className="h-[18px] w-[18px]" />
            </button>
          </span>
        </header>

        <main id="main" className="flex-1 px-4 pt-4 pb-24 md:px-10 md:py-8 md:pb-12">
          <div className="mx-auto w-full max-w-[42rem] md:max-w-[54rem] xl:max-w-[64rem]">
            <Outlet />
          </div>
        </main>

        {/* 手机底栏：五项 */}
        <nav
          className="fixed inset-x-0 bottom-0 z-20 flex items-stretch gap-0.5 border-t border-line bg-card/95 px-2 pt-1.5 pb-[calc(env(safe-area-inset-bottom)+6px)] backdrop-blur-md md:hidden"
          aria-label="底部导航"
        >
          {MOBILE_PRIMARY_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              className={({ isActive }) => tabClass(isActive)}
            >
              <span className="relative">
                <Icon name={item.icon} className="h-5 w-5" />
                {item.to === '/review' && badgeText ? (
                  <span className="absolute -top-1 -right-2.5 min-w-[16px] rounded-full bg-accent px-1 py-[1px] text-center text-[9.5px] leading-tight font-bold text-on-accent tabular-nums">
                    {badgeText}
                  </span>
                ) : null}
              </span>
              <span>{item.label}</span>
            </NavLink>
          ))}
        </nav>
      </div>

    </div>
  );
}
