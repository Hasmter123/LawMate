/** 导航结构：桌面侧栏与手机底栏共用一份定义，避免两处不同步。 */
import type { IconName } from '@/components/Icon';

export interface NavItem {
  to: string;
  label: string;
  icon: IconName;
  /** 手机底栏是否显示（底栏最多 4 项，其余进"更多"）。 */
  primary: boolean;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { to: '/', label: '今日', icon: 'home', primary: true },
  { to: '/practice', label: '刷题', icon: 'practice', primary: false },
  { to: '/bank', label: '题库', icon: 'bank', primary: true },
  { to: '/wrong', label: '错题', icon: 'wrong', primary: true },
  { to: '/review', label: '记忆', icon: 'review', primary: true },
  { to: '/knowledge', label: '知识', icon: 'knowledge', primary: false },
  { to: '/stats', label: '统计', icon: 'stats', primary: false },
  { to: '/settings', label: '设置', icon: 'settings', primary: false },
];

export const MOBILE_PRIMARY_ITEMS = NAV_ITEMS.filter((i) => i.primary);
