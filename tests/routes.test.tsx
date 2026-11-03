import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import { routeObjects } from '@/routes';

function renderAt(path: string) {
  const router = createMemoryRouter(routeObjects, { initialEntries: [path] });
  return render(<RouterProvider router={router} />);
}

describe('路由与布局', () => {
  it('根路径渲染今日页，并显示导航', async () => {
    renderAt('/');
    expect(await screen.findByRole('heading', { name: '今日概览' })).toBeInTheDocument();
    expect(screen.getAllByRole('navigation').length).toBeGreaterThan(0);
    expect(screen.getAllByText('题库').length).toBeGreaterThan(0);
  });

  it('每条主路由都能直达（不依赖点击跳转）', async () => {
    const cases: [string, string][] = [
      ['/bank', '题目'],
      ['/practice', '开始一组题'],
      ['/knowledge', '知识中心'],
      ['/wrong', '错题中心'],
      ['/review', '记忆中心'],
      ['/stats', '学习统计'],
    ];

    for (const [path, heading] of cases) {
      const view = renderAt(path);
      expect(await screen.findByRole('heading', { name: heading, level: 1 })).toBeInTheDocument();
      view.unmount();
    }
  });

  it('设置页与子页可达', async () => {
    const view = renderAt('/settings');
    expect(await screen.findByRole('heading', { name: '系统', level: 1 })).toBeInTheDocument();
    view.unmount();

    const view2 = renderAt('/settings/data');
    expect(await screen.findByRole('heading', { name: '数据与备份', level: 1 })).toBeInTheDocument();
    view2.unmount();
  });

  it('未知路径进入 404 而不是白屏', async () => {
    renderAt('/no-such-page');
    expect(await screen.findByRole('heading', { name: '页面不存在' })).toBeInTheDocument();
  });
});
