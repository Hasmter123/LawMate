import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { db } from '@/db/db';
import {
  computeSwipeFrame,
  evaluateSwipeRelease,
  isSystemEdgeTouch,
  resolveSwipeLock,
  SWIPE_MAX_ROTATE_DEG,
} from '@/domain/swipePhysics';
import { routeObjects } from '@/routes';
import { questionSchema, type Question } from '@/schemas';
import { startSession } from '@/useCases/practice';

function makeObjective(id: string, title: string): Question {
  const now = Date.now();
  return questionSchema.parse({
    id,
    bankId: 'bank_swipe_7a',
    subjectId: 'civil-law',
    type: 'single',
    stem: `${title}：关于民事法律行为的效力，下列哪一说法正确？`,
    options: [
      { key: 'A', text: `${title} 选项一` },
      { key: 'B', text: `${title} 选项二` },
    ],
    answerKeys: ['A'],
    analysis: '《民法典》第143条。',
    sourceIds: ['src_swipe'],
    status: 'active',
    reviewStatus: 'reviewed',
    createdAt: now,
    updatedAt: now,
  });
}

function dispatchTouch(
  el: HTMLElement,
  type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel',
  x: number,
  y: number,
) {
  const touch = { clientX: x, clientY: y, identifier: 1 } as Touch;
  const event = new Event(type, { bubbles: true, cancelable: true }) as TouchEvent;
  Object.defineProperty(event, 'touches', {
    value: type === 'touchend' || type === 'touchcancel' ? [] : [touch],
  });
  Object.defineProperty(event, 'changedTouches', {
    value: [touch],
  });
  el.dispatchEvent(event);
}

describe('Step 7A：客观题左右滑动手势仲裁、倾角限幅与异常中断复位', () => {
  beforeEach(async () => {
    await db.open();
    await Promise.all([
      db.questions.clear(),
      db.sessions.clear(),
      db.attempts.clear(),
      db.wrongItems.clear(),
    ]);
  });

  afterEach(async () => {
    cleanup();
    vi.restoreAllMocks();
    await Promise.all([
      db.questions.clear(),
      db.sessions.clear(),
      db.attempts.clear(),
      db.wrongItems.clear(),
    ]);
  });

  it('纯函数校验：28px 侧滑避让、1.2x 方向偏置、±2deg 倾角上限与 40px/0.45px/ms 轻甩阈值', () => {
    expect(isSystemEdgeTouch(12, 390)).toBe(true);
    expect(isSystemEdgeTouch(375, 390)).toBe(true);
    expect(isSystemEdgeTouch(28, 390)).toBe(false);
    expect(isSystemEdgeTouch(200, 390)).toBe(false);

    // 1.2x 偏置：斜向偏向垂直（dx=15, dy=14 -> 15 <= 16.8）必须判为 vertical
    expect(resolveSwipeLock(15, 14)).toBe('vertical');
    // 明确水平（dx=20, dy=10 -> 20 > 12）判为 horizontal
    expect(resolveSwipeLock(20, 10)).toBe('horizontal');

    // 大位移下倾角严格钳制在 ±2deg
    const frameRight = computeSwipeFrame({
      dx: 300,
      containerWidth: 360,
      canGoPrev: true,
      canGoNext: true,
    });
    expect(frameRight.rotateDeg).toBe(SWIPE_MAX_ROTATE_DEG);
    const frameLeft = computeSwipeFrame({
      dx: -300,
      containerWidth: 360,
      canGoPrev: true,
      canGoNext: true,
    });
    expect(frameLeft.rotateDeg).toBe(-SWIPE_MAX_ROTATE_DEG);

    // 快速轻甩：40px / 80ms = 0.5px/ms >= 0.45px/ms -> 切题
    expect(
      evaluateSwipeRelease({
        dx: -40,
        elapsedMs: 80,
        containerWidth: 400,
        canGoPrev: false,
        canGoNext: true,
      }),
    ).toEqual({ kind: 'commit', direction: 'next' });
  });

  it('系统侧滑避让、拖拽后防误触点击、touchcancel 立即归位与 prefers-reduced-motion 无动画切换', async () => {
    await db.questions.bulkAdd([makeObjective('q_s1', '第一题'), makeObjective('q_s2', '第二题')]);
    const { session } = await startSession({
      mode: 'practice',
      questionIds: ['q_s1', 'q_s2'],
      count: 2,
      policy: 'all-or-nothing',
      instantFeedback: true,
    });

    const router = createMemoryRouter(routeObjects, {
      initialEntries: [`/practice/session/${session.id}`],
    });
    render(<RouterProvider router={router} />);

    expect(await screen.findByText(/第一题：关于民事法律行为/)).toBeTruthy();
    const stage = screen.getByRole('main', { name: '作答区域' });

    // 1. 起点在左侧 28px 安全区内（clientX = 10）-> 不接管，不切题
    dispatchTouch(stage, 'touchstart', 10, 200);
    dispatchTouch(stage, 'touchmove', 160, 202);
    dispatchTouch(stage, 'touchend', 160, 202);
    expect(screen.getByText('1/2')).toBeTruthy();

    // 2. 在选项上水平轻拖未达切题阈值后松手，紧随其后的合成 click 被拦截，不会误选选项
    const optA = screen.getByRole('button', { name: /第一题 选项一/ });
    dispatchTouch(optA, 'touchstart', 200, 300);
    dispatchTouch(optA, 'touchmove', 170, 302);
    dispatchTouch(optA, 'touchend', 170, 302);
    fireEvent.click(optA);
    expect((screen.getByRole('button', { name: '确认提交' }) as HTMLButtonElement).disabled).toBe(
      true,
    );

    // 3. touchcancel 中断拖拽 -> 立即归位且绝不切题
    const card = stage.firstElementChild as HTMLElement;
    dispatchTouch(stage, 'touchstart', 260, 220);
    dispatchTouch(stage, 'touchmove', 120, 222);
    expect(card.style.transform).toContain('translate3d');
    dispatchTouch(stage, 'touchcancel', 120, 222);
    expect(card.style.transform).toBe('');
    expect(screen.getByText('1/2')).toBeTruthy();

    // 4. 开启 prefers-reduced-motion: reduce -> 水平滑过阈值直接无动画切到第 2 题
    vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }));

    dispatchTouch(stage, 'touchstart', 280, 220);
    dispatchTouch(stage, 'touchmove', 120, 222);
    // 减少动态效果时不施加跟手位移
    expect(card.style.transform).toBe('');
    dispatchTouch(stage, 'touchend', 120, 222);

    await waitFor(() => {
      expect(screen.getByText('2/2')).toBeTruthy();
      expect(screen.getByText(/第二题：关于民事法律行为/)).toBeTruthy();
    });
  });
});
