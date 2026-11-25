import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';

import { Icon } from '@/components/Icon';
import { MOBILE_PRIMARY_ITEMS, NAV_ITEMS } from '@/navigation';
import { APP_VERSION } from '@shared/constants';

/** 品牌标记：方块里一个字，比引入图标库或画一个假 logo 都便宜，也不会随主题失真。 */
function BrandMark({ className = '' }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-[2px] bg-accent font-display text-[15px] leading-none font-semibold text-on-accent ${className}`}
    >
      法
    </span>
  );
}

function navClass(isActive: boolean): string {
  const base =
    'flex items-center gap-2.5 border-l-2 border-transparent px-5 py-2 text-sm transition-colors duration-150';
  return isActive
    ? `${base} border-l-accent bg-accent-soft font-medium text-accent`
    : `${base} text-muted hover:bg-surface-2 hover:text-ink`;
}

const tabClass = (isActive: boolean) =>
  `flex flex-col items-center gap-1 py-2.5 text-[11px] transition-colors ${
    isActive ? 'font-medium text-accent' : 'text-muted'
  }`;

const SECONDARY_ITEMS = NAV_ITEMS.filter((i) => !i.primary);

export default function AppLayout() {
  const location = useLocation();
  const [moreOpen, setMoreOpen] = useState(false);
  const moreActive = SECONDARY_ITEMS.some(
    (i) => location.pathname === i.to || location.pathname.startsWith(`${i.to}/`),
  );

  // 切页即关：抽屉里点走之后不该还挂着
  useEffect(() => {
    setMoreOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!moreOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreOpen(false);
    };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [moreOpen]);
  // 答题页要专注：不显示任何导航，避免误触离开而丢掉作答。
  const isFocusMode = location.pathname.startsWith('/practice/session/');

  if (isFocusMode) {
    return (
      <div className="min-h-full">
        <Outlet />
      </div>
    );
  }

  return (
    <div className="min-h-full md:grid md:grid-cols-[236px_1fr]">
      <a
        href="#main"
        className="sr-only rounded-ctl bg-surface px-3 py-2 text-sm focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50 focus:shadow-pop"
      >
        跳到主要内容
      </a>

      {/* 桌面侧栏 */}
      <aside className="hidden border-r border-line bg-surface-2 md:flex md:flex-col">
        <div className="flex items-center gap-2.5 px-5 pt-6 pb-5">
          <BrandMark />
          <div className="min-w-0">
            <p className="font-display text-[17px] leading-tight font-semibold tracking-[0.01em]">
              LawMate
            </p>
            <p className="mt-1 text-[10px] leading-tight tracking-[0.06em] text-muted">
              法学学习 · 本地优先
            </p>
          </div>
        </div>
        <nav className="flex-1 space-y-0 px-0" aria-label="主导航">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              className={({ isActive }) => navClass(isActive)}
            >
              <Icon name={item.icon} className="h-[18px] w-[18px]" />
              <span>{item.label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-line px-5 py-3 text-[10.5px] leading-relaxed text-muted lm-mono">
          v{APP_VERSION} · 数据只存在这台设备
        </div>
      </aside>

      <div className="flex min-h-full flex-col">
        {/* 手机顶栏 */}
        {/* 手机顶栏：高度对齐系统栏（44px ≈ 参考类 app 的导航条），
            用不透明底色，避免滚动时状态栏下方出现一条半透明色差 */}
        <header className="sticky top-0 z-10 flex h-11 items-center justify-between border-b border-line bg-surface px-4 md:hidden">
          <span className="flex items-center gap-2">
            <BrandMark className="h-[22px] w-[22px] rounded-[2px] text-[12px]" />
            <span className="font-display text-[15px] font-semibold tracking-[0.01em]">LawMate</span>
          </span>
          <NavLink
            to="/settings"
            className="flex h-11 w-11 items-center justify-center rounded-ctl text-muted transition-colors hover:bg-surface-2 hover:text-ink"
            aria-label="设置"
          >
            <Icon name="settings" className="h-5 w-5" />
          </NavLink>
        </header>

        <main id="main" className="flex-1 px-4 py-5 pb-24 md:px-10 md:py-9 md:pb-12">
          <Outlet />
        </main>

        {/* 手机底栏 */}
        <nav
          className="fixed inset-x-0 bottom-0 z-10 grid grid-cols-5 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
          aria-label="底部导航"
        >
          {MOBILE_PRIMARY_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              className={({ isActive }) => tabClass(isActive)}
            >
              <Icon name={item.icon} />
              <span>{item.label}</span>
            </NavLink>
          ))}
          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            aria-expanded={moreOpen}
            aria-haspopup="dialog"
            className={tabClass(moreActive)}
          >
            <Icon name="more" />
            <span>更多</span>
          </button>
        </nav>

        {moreOpen ? (
          <div className="fixed inset-0 z-40 md:hidden" role="dialog" aria-modal="true" aria-label="更多入口">
            <button
              type="button"
              aria-label="关闭"
              onClick={() => setMoreOpen(false)}
              className="absolute inset-0 bg-ink/35"
            />
            <div className="lm-sheet absolute inset-x-0 bottom-0 border-t border-line bg-surface pb-[calc(env(safe-area-inset-bottom)+10px)]">
              <div className="flex items-center justify-between px-5 pt-3.5 pb-1">
                <span className="lm-mono text-[10.5px] tracking-[0.1em] text-muted">更多</span>
                <button
                  type="button"
                  onClick={() => setMoreOpen(false)}
                  className="px-2 py-1 text-[13px] text-muted transition-colors hover:text-ink"
                >
                  关闭
                </button>
              </div>
              <ul className="pb-2">
                {SECONDARY_ITEMS.map((item) => (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      end={item.to === '/'}
                      onClick={() => setMoreOpen(false)}
                      className={({ isActive }) =>
                        `flex min-h-12 items-center gap-3 px-5 text-sm transition-colors ${
                          isActive
                            ? 'bg-accent-soft font-medium text-accent'
                            : 'text-ink-2 hover:bg-surface-2'
                        }`
                      }
                    >
                      <Icon name={item.icon} className="h-[18px] w-[18px]" />
                      <span>{item.label}</span>
                    </NavLink>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
