import { render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import { routeObjects } from '@/routes';

function renderAt(path: string) {
  const router = createMemoryRouter(routeObjects, { initialEntries: [path] });
  return render(<RouterProvider router={router} />);
}

describe('路由与布局', () => {
  it('根路径渲染今日页，并显示五格底栏', async () => {
    renderAt('/');
    expect(await screen.findByRole('heading', { name: '今日研习' })).toBeInTheDocument();
    expect(screen.getAllByRole('navigation').length).toBeGreaterThan(0);
    for (const label of ['今日', '法典', '刷题', '复习', '我的']) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
  });

  it('每条主路由都能直达（不依赖点击跳转）', async () => {
    const cases: [string, string][] = [
      ['/knowledge', '法典与案例'],
      ['/practice', '题库与刷题'],
      ['/review', '复习中心'],
      ['/profile', '学习统计与设置'],
      ['/stats', '学习统计'],
    ];

    for (const [path, heading] of cases) {
      const view = renderAt(path);
      expect(
        await screen.findByRole('heading', { name: heading, level: 1 }, { timeout: 4000 }),
      ).toBeInTheDocument();
      view.unmount();
    }
  });

  it('旧路径重定向到新入口，不留 404', async () => {
    const bankView = renderAt('/bank');
    expect(
      await screen.findByRole('heading', { name: '题库与刷题', level: 1 }, { timeout: 4000 }),
    ).toBeInTheDocument();
    bankView.unmount();

    const wrongView = renderAt('/wrong');
    expect(
      await screen.findByRole('heading', { name: '复习中心', level: 1 }, { timeout: 4000 }),
    ).toBeInTheDocument();
    wrongView.unmount();
  });

  it('设置页与子页可达', async () => {
    const view = renderAt('/settings');
    expect(
      await screen.findByRole('heading', { name: '系统', level: 1 }, { timeout: 4000 }),
    ).toBeInTheDocument();
    view.unmount();

    const view2 = renderAt('/settings/data');
    expect(
      await screen.findByRole('heading', { name: '数据与备份', level: 1 }, { timeout: 4000 }),
    ).toBeInTheDocument();
    view2.unmount();
  });

  it('未知路径进入 404 而不是白屏', async () => {
    renderAt('/no-such-page');
    expect(
      await screen.findByRole('heading', { name: '页面不存在' }, { timeout: 4000 }),
    ).toBeInTheDocument();
  });
});
