import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { db } from '@/db/db';
import { haptic } from '@/domain/haptic';
import {
  computeSwipeFrame,
  evaluateSwipeRelease,
  resolveSwipeLock,
  SWIPE_BOUNDARY_DAMPING,
  SWIPE_ROTATE_FACTOR,
} from '@/domain/swipePhysics';
import { routeObjects } from '@/routes';
import { questionSchema, type Question } from '@/schemas';
import { startSession } from '@/useCases/practice';

function makeSingleQuestion(id: string, answer: 'A' | 'B' = 'A'): Question {
  const now = Date.now();
  return questionSchema.parse({
    id,
    bankId: 'bank_test',
    subjectId: 'civil-law',
    type: 'single',
    stem: `甲将电脑借给乙使用，乙擅自以市价卖给不知情的丙。关于本案第 ${id} 题，下列哪一说法正确？`,
    options: [
      { key: 'A', text: '丙可以善意取得该电脑所有权', explain: '符合民法典第311条善意取得要件。' },
      { key: 'B', text: '丙不能取得所有权', explain: '非遗失物且已交付，构成善意取得。' },
    ],
    answerKeys: [answer],
    analysis: '依据《民法典》第311条，无权处分且受让人善意、合理价格并完成交付的，发生善意取得。',
    tags: ['善意取得'],
    difficulty: 2,
    sourceIds: ['src_test'],
    status: 'active',
    reviewStatus: 'reviewed',
    createdAt: now,
    updatedAt: now,
  });
}

describe('haptic 安全触觉封装', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('navigator.vibrate 可用时转发节奏并返回 true', () => {
    const vibrateMock = vi.fn().mockReturnValue(true);
    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      value: vibrateMock,
    });

    expect(haptic(15)).toBe(true);
    expect(haptic([25, 45, 25])).toBe(true);
    expect(vibrateMock).toHaveBeenNthCalledWith(1, 15);
    expect(vibrateMock).toHaveBeenNthCalledWith(2, [25, 45, 25]);
  });

  it('navigator.vibrate 不可用或抛错时安全降级返回 false', () => {
    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      value: undefined,
    });
    expect(haptic(10)).toBe(false);

    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      value: () => {
        throw new Error('blocked');
      },
    });
    expect(haptic(40)).toBe(false);
  });
});

describe('swipePhysics 左右滑动切题物理计算', () => {
  it('仅当 |dx| > |dy| 且超过 10px 时锁定水平拖拽，避免误抢垂直滚动', () => {
    expect(resolveSwipeLock(6, 4)).toBe('undecided');
    expect(resolveSwipeLock(10, 2)).toBe('undecided');
    expect(resolveSwipeLock(12, 5)).toBe('horizontal');
    expect(resolveSwipeLock(-18, 9)).toBe('horizontal');
    expect(resolveSwipeLock(12, 16)).toBe('vertical');
    expect(resolveSwipeLock(5, 14)).toBe('vertical');
  });

  it('跟手阶段计算微倾角与边界 0.3 倍阻尼', () => {
    const normal = computeSwipeFrame({
      dx: -120,
      containerWidth: 400,
      canGoPrev: true,
      canGoNext: true,
    });
    expect(normal.isBoundary).toBe(false);
    expect(normal.effectiveDx).toBe(-120);
    expect(normal.rotateDeg).toBeCloseTo(-120 * SWIPE_ROTATE_FACTOR, 5);
    expect(normal.crossedThreshold).toBe(true);
    expect(normal.opacity).toBeLessThan(1);

    const startBoundary = computeSwipeFrame({
      dx: 100,
      containerWidth: 400,
      canGoPrev: false,
      canGoNext: true,
    });
    expect(startBoundary.isBoundary).toBe(true);
    expect(startBoundary.effectiveDx).toBeCloseTo(100 * SWIPE_BOUNDARY_DAMPING, 5);
    expect(startBoundary.crossedThreshold).toBe(false);
  });

  it('松手判定：超过 25% 宽度或快速轻扫切题，不足回弹，越界返回边界提示', () => {
    expect(
      evaluateSwipeRelease({
        dx: -110,
        elapsedMs: 320,
        containerWidth: 400,
        canGoPrev: true,
        canGoNext: true,
      }),
    ).toEqual({ kind: 'commit', direction: 'next' });

    expect(
      evaluateSwipeRelease({
        dx: 60,
        elapsedMs: 90,
        containerWidth: 400,
        canGoPrev: true,
        canGoNext: true,
      }),
    ).toEqual({ kind: 'commit', direction: 'prev' });

    expect(
      evaluateSwipeRelease({
        dx: -50,
        elapsedMs: 400,
        containerWidth: 400,
        canGoPrev: true,
        canGoNext: true,
      }),
    ).toEqual({ kind: 'rebound' });

    expect(
      evaluateSwipeRelease({
        dx: 40,
        elapsedMs: 200,
        containerWidth: 400,
        canGoPrev: false,
        canGoNext: true,
      }),
    ).toEqual({ kind: 'boundary', edge: 'start', notify: true });
  });
});

describe('PracticeSession Android 紧凑三段式布局、动效与震动反馈', () => {
  async function clearAll() {
    await Promise.all([
      db.questions.clear(),
      db.sessions.clear(),
      db.attempts.clear(),
      db.wrongItems.clear(),
      db.cards.clear(),
    ]);
  }

  beforeEach(async () => {
    await db.open();
    await clearAll();
    localStorage.clear();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await clearAll();
  });

  it('100dvh 三段式锁定、连续答对 3 题浮现「3 连斩」徽章并触发对应震动、交卷播放红色印章', async () => {
    const vibrateMock = vi.fn().mockReturnValue(true);
    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      value: vibrateMock,
    });

    const qs = [
      makeSingleQuestion('q_and_1', 'A'),
      makeSingleQuestion('q_and_2', 'A'),
      makeSingleQuestion('q_and_3', 'A'),
    ];
    await db.questions.bulkPut(qs);

    const { session } = await startSession({
      mode: 'practice',
      count: 3,
      policy: 'all-or-nothing',
      instantFeedback: true,
      questionIds: qs.map((q) => q.id),
    });

    const router = createMemoryRouter(routeObjects, {
      initialEntries: [`/practice/session/${session.id}`],
    });
    render(<RouterProvider router={router} />);

    // 1. 验证 100dvh 三段式外壳与固定顶栏/底栏关键按钮，以及 M3 48px×48px 热区规范
    const shell = await screen.findByTestId('practice-shell');
    expect(shell.className).toContain('h-[100dvh]');
    expect(shell.className).toContain('overflow-hidden');
    expect(screen.getByText('1/3')).toBeInTheDocument();

    const m3Targets = [
      screen.getByRole('button', { name: '退出练习' }),
      screen.getByRole('button', { name: '阅读排版偏好' }),
      screen.getByRole('switch', { name: '人物标色' }),
      screen.getByRole('button', { name: '交卷' }),
      screen.getByRole('button', { name: /答题卡/ }),
      screen.getByRole('button', { name: /不确定/ }),
      screen.getByRole('button', { name: '确认提交' }),
      screen.getByRole('button', { name: '排除选项 A' }),
    ];
    for (const el of m3Targets) {
      expect(el.className).toContain('min-h-[48px]');
      expect(el.className).toContain('min-w-[48px]');
    }
    expect(screen.getByRole('button', { name: '确认提交' })).toBeDisabled();

    // 2. 连续答对 3 题：验证确认提交 → 原地切换「下一题」，第 3 题答对浮现「3 连斩」
    for (let i = 0; i < 3; i++) {
      fireEvent.click(await screen.findByText(/可以善意取得该电脑所有权/));
      const submitBtn = screen.getByRole('button', { name: '确认提交' });
      expect(submitBtn).toBeEnabled();
      fireEvent.click(submitBtn);

      await waitFor(() => expect(vibrateMock).toHaveBeenCalledWith(15));
      if (i < 2) {
        const nextBtn = await screen.findByRole('button', { name: '下一题' });
        fireEvent.click(nextBtn);
      }
    }

    expect(await screen.findByText('3 连斩')).toBeInTheDocument();

    // 3. 点击右上角「交卷」→ 确认 → 出现「已交卷」印章 → 触发 haptic(40) 并跳转到结果页
    fireEvent.click(screen.getByRole('button', { name: '交卷' }));
    fireEvent.click(await screen.findByRole('button', { name: '确认交卷' }));

    expect(await screen.findByRole('status', { name: '已交卷' })).toBeInTheDocument();
    await waitFor(() => expect(vibrateMock).toHaveBeenCalledWith(40), { timeout: 1500 });
    await waitFor(
      () => expect(router.state.location.pathname).toBe(`/practice/result/${session.id}`),
      { timeout: 1500 },
    );
  });

  it('答错触发 [25, 45, 25] 震动反馈与错误选项抖动样式', async () => {
    const vibrateMock = vi.fn().mockReturnValue(true);
    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      value: vibrateMock,
    });

    const q = makeSingleQuestion('q_and_wrong', 'A');
    await db.questions.put(q);

    const { session } = await startSession({
      mode: 'practice',
      count: 1,
      policy: 'all-or-nothing',
      instantFeedback: true,
      questionIds: [q.id],
    });

    const router = createMemoryRouter(routeObjects, {
      initialEntries: [`/practice/session/${session.id}`],
    });
    render(<RouterProvider router={router} />);

    const wrongText = await screen.findByText(/不能取得所有权/);
    fireEvent.click(wrongText);
    fireEvent.click(screen.getByRole('button', { name: '确认提交' }));

    await waitFor(() => expect(vibrateMock).toHaveBeenCalledWith([25, 45, 25]));
    const wrongLi = wrongText.closest('li');
    await waitFor(() => {
      expect(wrongLi?.className).toContain('lm-shake');
      expect(wrongLi?.className).toContain('border-bad');
    });
  });
});
