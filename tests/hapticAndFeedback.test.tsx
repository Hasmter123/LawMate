import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { db } from '@/db/db';
import {
  HAPTIC_ENABLED_KEY,
  haptic,
  loadHapticEnabled,
  saveHapticEnabled,
} from '@/domain/haptic';
import { routeObjects } from '@/routes';
import { questionSchema, type Question } from '@/schemas';
import { startSession } from '@/useCases/practice';

function makeObjective(id: string): Question {
  const now = Date.now();
  return questionSchema.parse({
    id,
    bankId: 'bank_7b',
    subjectId: 'civil-law',
    type: 'single',
    stem: `题干 ${id}：民事法律行为有效要件`,
    options: [
      { key: 'A', text: '正确选项' },
      { key: 'B', text: '干扰选项' },
    ],
    answerKeys: ['A'],
    analysis: '《民法典》第143条。',
    sourceIds: ['src_7b'],
    status: 'active',
    reviewStatus: 'reviewed',
    createdAt: now,
    updatedAt: now,
  });
}

function dispatchTouch(
  el: HTMLElement,
  type: 'touchstart' | 'touchmove' | 'touchend',
  x: number,
  y: number,
) {
  const touch = { clientX: x, clientY: y, identifier: 1 } as Touch;
  const event = new Event(type, { bubbles: true, cancelable: true }) as TouchEvent;
  Object.defineProperty(event, 'touches', { value: type === 'touchend' ? [] : [touch] });
  Object.defineProperty(event, 'changedTouches', { value: [touch] });
  el.dispatchEvent(event);
}

describe('Step 7B：触感震动开关、单次拖拽阈值防抖锁与交卷印章点击跳过', () => {
  beforeEach(async () => {
    window.localStorage.removeItem(HAPTIC_ENABLED_KEY);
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
    window.localStorage.removeItem(HAPTIC_ENABLED_KEY);
    await Promise.all([
      db.questions.clear(),
      db.sessions.clear(),
      db.attempts.clear(),
      db.wrongItems.clear(),
    ]);
  });

  it('haptic() 默认开启、关闭开关后静默不震动、底层抛错安全降级', () => {
    const vibrateMock = vi.fn(() => true);
    Object.defineProperty(navigator, 'vibrate', { value: vibrateMock, configurable: true });

    expect(loadHapticEnabled()).toBe(true);
    expect(haptic(15)).toBe(true);
    expect(vibrateMock).toHaveBeenCalledWith(15);

    saveHapticEnabled(false);
    expect(loadHapticEnabled()).toBe(false);
    expect(haptic([25, 45, 25])).toBe(false);
    expect(vibrateMock).toHaveBeenCalledTimes(1);

    saveHapticEnabled(true);
    vibrateMock.mockImplementationOnce(() => {
      throw new Error('Power save mode');
    });
    expect(haptic(40)).toBe(false);
  });

  it('Aa 浮层可切换触感震动、单次拖拽越过 25% 仅震 1 次、交卷印章支持点击跳过', async () => {
    const vibrateMock = vi.fn(() => true);
    Object.defineProperty(navigator, 'vibrate', { value: vibrateMock, configurable: true });

    await db.questions.bulkAdd([makeObjective('q_7b_1'), makeObjective('q_7b_2')]);
    const { session } = await startSession({
      mode: 'practice',
      questionIds: ['q_7b_1', 'q_7b_2'],
      count: 2,
      policy: 'all-or-nothing',
      instantFeedback: true,
    });

    const router = createMemoryRouter(routeObjects, {
      initialEntries: [`/practice/session/${session.id}`],
    });
    render(<RouterProvider router={router} />);

    expect(await screen.findByText(/题干 q_7b_1/)).toBeTruthy();
    const stage = screen.getByRole('main', { name: '作答区域' });
    Object.defineProperty(stage, 'clientWidth', { value: 360, configurable: true });

    // 1. 打开 Aa 浮层关闭「触感震动」，答错题目不再震动
    fireEvent.click(screen.getByRole('button', { name: '阅读排版偏好' }));
    const hapticSwitch = screen.getByRole('switch', { name: '触感震动' });
    expect(hapticSwitch.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(hapticSwitch);
    expect(loadHapticEnabled()).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '阅读排版偏好' }));

    vibrateMock.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /干扰选项/ }));
    fireEvent.click(screen.getByRole('button', { name: '确认提交' }));
    await screen.findByText('回答错误');
    expect(vibrateMock).not.toHaveBeenCalled();

    // 2. 重新开启「触感震动」，单次拖拽连续多次 touchmove 超过 25%（容器宽 360 -> 阈值 90px），仅触发 1 次 haptic(10)
    saveHapticEnabled(true);
    vibrateMock.mockClear();
    dispatchTouch(stage, 'touchstart', 300, 200);
    dispatchTouch(stage, 'touchmove', 190, 201); // dx = -110 (> 90)
    dispatchTouch(stage, 'touchmove', 170, 201); // dx = -130 (持续超阈值不得重复震)
    dispatchTouch(stage, 'touchmove', 150, 201); // dx = -150
    expect(vibrateMock).toHaveBeenCalledTimes(1);
    expect(vibrateMock).toHaveBeenCalledWith(10);
    dispatchTouch(stage, 'touchmove', 290, 201);
    dispatchTouch(stage, 'touchend', 290, 201);

    // 3. 交卷确认后弹出印章层，点击印章层可立即跳过进入成绩页
    fireEvent.click(screen.getByRole('button', { name: '交卷' }));
    fireEvent.click(await screen.findByRole('button', { name: '确认交卷' }));
    const stampOverlay = await screen.findByRole('status', { name: '已交卷' });
    fireEvent.click(stampOverlay);

    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/practice/result/${session.id}`);
    });
  });
});
