import { createBrowserRouter, type RouteObject } from 'react-router-dom';

import AppLayout from '@/components/layout/AppLayout';
import Bank from '@/pages/Bank';
import Dashboard from '@/pages/Dashboard';
import Knowledge from '@/pages/Knowledge';
import KnowledgeDetail from '@/pages/KnowledgeDetail';
import NotFound from '@/pages/NotFound';
import Practice from '@/pages/Practice';
import PracticeResult from '@/pages/PracticeResult';
import PracticeSession from '@/pages/PracticeSession';
import QuestionDetail from '@/pages/QuestionDetail';
import Review from '@/pages/Review';
import ReviewCard from '@/pages/ReviewCard';
import Settings from '@/pages/Settings';
import SettingsAi from '@/pages/settings/Ai';
import SettingsData from '@/pages/settings/Data';
import Stats from '@/pages/Stats';
import Wrong from '@/pages/Wrong';

/**
 * 路由表（唯一来源）。单独导出 routeObjects，测试可用 createMemoryRouter 复用，
 * 不必依赖真实 history。
 */
export const routeObjects: RouteObject[] = [
  {
    path: '/',
    element: <AppLayout />,
    children: [
      { index: true, element: <Dashboard /> },
      { path: 'practice', element: <Practice /> },
      { path: 'practice/session/:sessionId', element: <PracticeSession /> },
      { path: 'practice/result/:sessionId', element: <PracticeResult /> },
      { path: 'bank', element: <Bank /> },
      { path: 'bank/q/:questionId', element: <QuestionDetail /> },
      { path: 'knowledge', element: <Knowledge /> },
      { path: 'knowledge/:knowledgeId', element: <KnowledgeDetail /> },
      { path: 'wrong', element: <Wrong /> },
      { path: 'review', element: <Review /> },
      { path: 'review/card/:cardId', element: <ReviewCard /> },
      { path: 'stats', element: <Stats /> },
      { path: 'settings', element: <Settings /> },
      { path: 'settings/data', element: <SettingsData /> },
      { path: 'settings/ai', element: <SettingsAi /> },
      { path: '*', element: <NotFound /> },
    ],
  },
];

export const router = createBrowserRouter(routeObjects);
