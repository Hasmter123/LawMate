import { NavLink, Outlet, useLocation } from 'react-router-dom';

import { Icon } from '@/components/Icon';
import { MOBILE_PRIMARY_ITEMS, NAV_ITEMS } from '@/navigation';
import { APP_VERSION } from '@shared/constants';

function navClass(isActive: boolean): string {
  const base =
    'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors duration-150';
  return isActive
    ? `${base} bg-accent-soft text-accent font-medium`
    : `${base} text-muted hover:bg-surface-2 hover:text-ink`;
}

export default function AppLayout() {
  const location = useLocation();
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
    <div className="min-h-full md:grid md:grid-cols-[232px_1fr]">
      {/* 桌面侧栏 */}
      <aside className="hidden border-r border-line bg-surface-2/50 md:flex md:flex-col">
        <div className="px-5 pt-6 pb-4">
          <p className="text-lg font-semibold tracking-tight">LawMate</p>
          <p className="mt-0.5 text-xs text-muted">法学学习系统 · 本地优先</p>
        </div>
        <nav className="flex-1 space-y-1 px-3" aria-label="主导航">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              className={({ isActive }) => navClass(isActive)}
            >
              <Icon name={item.icon} />
              <span>{item.label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-line px-5 py-3 text-[11px] text-muted">
          阶段 1 · v{APP_VERSION}
        </div>
      </aside>

      <div className="flex min-h-full flex-col">
        {/* 手机顶栏 */}
        <header className="sticky top-0 z-10 flex items-center justify-between border-b border-line bg-surface/90 px-4 py-3 backdrop-blur md:hidden">
          <span className="text-base font-semibold tracking-tight">LawMate</span>
          <NavLink to="/settings" className="text-muted" aria-label="设置">
            <Icon name="settings" />
          </NavLink>
        </header>

        <main className="flex-1 px-4 py-6 pb-24 md:px-10 md:py-10 md:pb-10">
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
              className={({ isActive }) =>
                `flex flex-col items-center gap-1 py-2.5 text-[11px] ${
                  isActive ? 'text-accent' : 'text-muted'
                }`
              }
            >
              <Icon name={item.icon} />
              <span>{item.label}</span>
            </NavLink>
          ))}
          <NavLink
            to="/settings"
            className={({ isActive }) =>
              `flex flex-col items-center gap-1 py-2.5 text-[11px] ${
                isActive ? 'text-accent' : 'text-muted'
              }`
            }
          >
            <Icon name="more" />
            <span>更多</span>
          </NavLink>
        </nav>
      </div>
    </div>
  );
}
