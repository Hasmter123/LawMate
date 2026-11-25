import { Navigate, createBrowserRouter, type RouteObject } from 'react-router-dom';

import AppShell from '@/components/layout/AppShell';
import Codex from '@/pages/Codex';
import KnowledgeDetail from '@/pages/KnowledgeDetail';
import NotFound from '@/pages/NotFound';
import PracticeHub from '@/pages/PracticeHub';
import PracticeResult from '@/pages/PracticeResult';
import PracticeSession from '@/pages/PracticeSession';
import Profile from '@/pages/Profile';
import QuestionDetail from '@/pages/QuestionDetail';
import ReviewCard from '@/pages/ReviewCard';
import ReviewHub from '@/pages/ReviewHub';
import Settings from '@/pages/Settings';
import SettingsData from '@/pages/settings/Data';
import Stats from '@/pages/Stats';
import Today from '@/pages/Today';

/**
 * 路由表（唯一来源）。单独导出 routeObjects，测试可用 createMemoryRouter 复用，
 * 不必依赖真实 history。
 *
 * 五个主入口（今日/法典/刷题/复习/我的）对应底栏；旧路径 /bank、/wrong 保留重定向，
 * 免得书签与历史记录变成 404。
 */
export const routeObjects: RouteObject[] = [
  {
    path: '/',
    element: <AppShell />,
    children: [
      { index: true, element: <Today /> },
      { path: 'knowledge', element: <Codex /> },
      { path: 'knowledge/:knowledgeId', element: <KnowledgeDetail /> },
      { path: 'practice', element: <PracticeHub /> },
      { path: 'practice/session/:sessionId', element: <PracticeSession /> },
      { path: 'practice/result/:sessionId', element: <PracticeResult /> },
      { path: 'bank/q/:questionId', element: <QuestionDetail /> },
      { path: 'review', element: <ReviewHub /> },
      { path: 'review/card/:cardId', element: <ReviewCard /> },
      { path: 'profile', element: <Profile /> },
      { path: 'stats', element: <Stats /> },
      { path: 'settings', element: <Settings /> },
      { path: 'settings/data', element: <SettingsData /> },
      { path: 'bank', element: <Navigate to="/practice" replace /> },
      { path: 'wrong', element: <Navigate to="/review?tab=mistakes" replace /> },
      { path: '*', element: <NotFound /> },
    ],
  },
];

export const router = createBrowserRouter(routeObjects);
