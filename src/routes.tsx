import { lazy, Suspense, type ReactNode } from 'react';
import { Navigate, createBrowserRouter, type RouteObject } from 'react-router-dom';

import AppShell from '@/components/layout/AppShell';
import PracticeHub from '@/pages/PracticeHub';
import PracticeSession from '@/pages/PracticeSession';
import ReviewHub from '@/pages/ReviewHub';
import Today from '@/pages/Today';

const Codex = lazy(() => import('@/pages/Codex'));
const KnowledgeDetail = lazy(() => import('@/pages/KnowledgeDetail'));
const NotFound = lazy(() => import('@/pages/NotFound'));
const PracticeResult = lazy(() => import('@/pages/PracticeResult'));
const Profile = lazy(() => import('@/pages/Profile'));
const QuestionDetail = lazy(() => import('@/pages/QuestionDetail'));
const ReviewCard = lazy(() => import('@/pages/ReviewCard'));
const Settings = lazy(() => import('@/pages/Settings'));
const SettingsData = lazy(() => import('@/pages/settings/Data'));
const Stats = lazy(() => import('@/pages/Stats'));

const fallback = <div className="py-12 text-center text-xs text-faint">加载中…</div>;

function wrap(node: ReactNode) {
  return <Suspense fallback={fallback}>{node}</Suspense>;
}

/**
 * 路由表（唯一来源）。单独导出 routeObjects，测试可用 createMemoryRouter 复用，
 * 不必依赖真实 history。
 *
 * 五个主入口（今日/法典/刷题/复习/我的）对应底栏；旧路径 /bank、/wrong 保留重定向，
 * 免得书签与历史记录变成 404。次级页面按需懒加载，压低首屏包体积。
 */
export const routeObjects: RouteObject[] = [
  {
    path: '/',
    element: <AppShell />,
    children: [
      { index: true, element: <Today /> },
      { path: 'knowledge', element: wrap(<Codex />) },
      { path: 'knowledge/:knowledgeId', element: wrap(<KnowledgeDetail />) },
      { path: 'practice', element: <PracticeHub /> },
      { path: 'practice/session/:sessionId', element: <PracticeSession /> },
      { path: 'practice/result/:sessionId', element: wrap(<PracticeResult />) },
      { path: 'bank/q/:questionId', element: wrap(<QuestionDetail />) },
      { path: 'review', element: <ReviewHub /> },
      { path: 'review/card/:cardId', element: wrap(<ReviewCard />) },
      { path: 'profile', element: wrap(<Profile />) },
      { path: 'stats', element: wrap(<Stats />) },
      { path: 'settings', element: wrap(<Settings />) },
      { path: 'settings/data', element: wrap(<SettingsData />) },
      { path: 'bank', element: <Navigate to="/practice" replace /> },
      { path: 'wrong', element: <Navigate to="/review?tab=mistakes" replace /> },
      { path: '*', element: wrap(<NotFound />) },
    ],
  },
];

export const router = createBrowserRouter(routeObjects);
