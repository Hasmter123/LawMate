import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { db } from '@/db/db';
import {
  countClozeBlanks,
  hasClozeSyntax,
  parseClozeSegments,
  resolveCardType,
  stripClozeMarkers,
} from '@/domain/cloze';
import { BUILT_IN_CLOZE_PERIOD_SEEDS } from '@/domain/clozeSeeds';
import { routeObjects } from '@/routes';
import { cardSchema, questionSchema, type Question } from '@/schemas';
import { startSession } from '@/useCases/practice';
import { importBuiltInClozeCards } from '@/useCases/review';

function makeObjectiveQuestion(id: string, answer: 'A' | 'B' = 'A'): Question {
  const now = Date.now();
  return questionSchema.parse({
    id,
    bankId: 'bank_hotkey',
    subjectId: 'civil-procedure',
    type: 'single',
    stem: `关于民事一审判决上诉期限（第 ${id} 题），下列哪一说法正确？`,
    options: [
      { key: 'A', text: '判决书送达之日起15日内' },
      { key: 'B', text: '判决书送达之日起10日内' },
    ],
    answerKeys: [answer],
    analysis: '依据《民事诉讼法》第171条，判决上诉期为15日，裁定上诉期为10日。',
    tags: ['上诉期限'],
    difficulty: 2,
    sourceIds: ['src_hotkey'],
    status: 'active',
    reviewStatus: 'reviewed',
    createdAt: now,
    updatedAt: now,
  });
}

describe('Cloze 遮字解析与 30 组法定期间内置种子', () => {
  beforeEach(async () => {
    await db.open();
    await db.cards.clear();
  });

  afterEach(async () => {
    await db.cards.clear();
  });

  it('正确解析 {{...}} 挖空语法并兼容旧卡片默认 standard 类型', () => {
    const sample = '当事人不服第一审判决的，有权在 {{15日}} 内上诉；不服裁定的为 {{10日}}。';
    expect(hasClozeSyntax(sample)).toBe(true);
    expect(countClozeBlanks(sample)).toBe(2);
    expect(parseClozeSegments(sample)).toEqual([
      { kind: 'text', text: '当事人不服第一审判决的，有权在 ' },
      { kind: 'blank', index: 0, answer: '15日' },
      { kind: 'text', text: ' 内上诉；不服裁定的为 ' },
      { kind: 'blank', index: 1, answer: '10日' },
      { kind: 'text', text: '。' },
    ]);
    expect(stripClozeMarkers(sample)).toContain('【15日】');

    const legacyCard = cardSchema.parse({
      id: 'cd_legacy_1',
      refType: 'knowledge',
      refId: 'kn_1',
      front: '旧卡正面',
      back: '旧卡背面',
      dueAt: 1000,
      createdAt: 1000,
      updatedAt: 1000,
    });
    expect(resolveCardType(legacyCard)).toBe('standard');
  });

  it('内置 30 组法定期间遮字种子覆盖五大科目且导入幂等', async () => {
    expect(BUILT_IN_CLOZE_PERIOD_SEEDS).toHaveLength(30);
    const ids = new Set(BUILT_IN_CLOZE_PERIOD_SEEDS.map((s) => s.id));
    expect(ids.size).toBe(30);

    const subjects = new Set(BUILT_IN_CLOZE_PERIOD_SEEDS.map((s) => s.subjectId));
    expect(subjects).toEqual(
      new Set([
        'civil-law',
        'criminal-law',
        'civil-procedure',
        'criminal-procedure',
        'administrative-law',
      ]),
    );

    for (const seed of BUILT_IN_CLOZE_PERIOD_SEEDS) {
      expect(countClozeBlanks(seed.clozeText)).toBeGreaterThanOrEqual(1);
      expect(seed.contrastNote.trim().length).toBeGreaterThan(5);
    }

    const first = await importBuiltInClozeCards(1000);
    expect(first).toEqual({ created: 30, skipped: 0, total: 30 });
    expect(await db.cards.count()).toBe(30);

    // 修改第一张卡进度后重复导入不得覆盖
    await db.cards.update('cd_cloze_period_01', { reps: 3, state: 'review' });
    const second = await importBuiltInClozeCards(2000);
    expect(second).toEqual({ created: 0, skipped: 30, total: 30 });
    expect((await db.cards.get('cd_cloze_period_01'))?.reps).toBe(3);
  });
});

describe('ReviewHub 遮字交互渲染、易混对比栏与快捷键', () => {
  async function clearAll() {
    await Promise.all([
      db.cards.clear(),
      db.reviewLogs.clear(),
      db.wrongItems.clear(),
      db.statutes.clear(),
    ]);
  }

  beforeEach(async () => {
    localStorage.clear();
    await db.open();
    await clearAll();
  });

  afterEach(async () => {
    localStorage.clear();
    await clearAll();
  });

  it('默认不强塞种子卡；点击「导入高频法定期间种子卡（可选）」后幂等写入 30 组，支持点击胶囊或 Enter 揭晓并展示易混对比栏与法条出处，C 键开关法典抽屉', async () => {
    const router = createMemoryRouter(routeObjects, { initialEntries: ['/review'] });
    render(<RouterProvider router={router} />);

    // 默认不强塞进用户队列
    expect(await db.cards.count()).toBe(0);
    const importButtons = await screen.findAllByRole('button', {
      name: /导入高频法定期间种子卡（可选）/,
    });
    fireEvent.click(importButtons[0]!);

    // 点击后写入 30 组并渲染 [ 遮挡期间 ] 交互胶囊
    await waitFor(async () => expect(await db.cards.count()).toBe(30));
    const masks = await screen.findAllByText('[ 遮挡期间 ]');
    expect(masks.length).toBeGreaterThanOrEqual(1);

    // 点击第一个胶囊平滑翻转为高亮正解
    fireEvent.click(masks[0]!);
    expect(screen.queryAllByText('[ 遮挡期间 ]').length).toBeLessThan(masks.length);

    // 按 Enter 全部揭晓并展示易混对比栏与法条出处
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(await screen.findByTestId('cloze-contrast-note')).toBeInTheDocument();
    expect(await screen.findByTestId('cloze-law-source')).toBeInTheDocument();

    // 按 C 一键打开与关闭法典速查抽屉
    fireEvent.keyDown(window, { key: 'c' });
    expect(await screen.findByRole('dialog', { name: '考场法典速查' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'c' });
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: '考场法典速查' })).not.toBeInTheDocument(),
    );
  });
});

describe('PracticeSession 宽屏双栏布局与桌面端快捷键', () => {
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
    localStorage.clear();
    await db.open();
    await clearAll();
  });

  afterEach(async () => {
    localStorage.clear();
    await clearAll();
  });

  it('宽屏右侧常驻答题卡与快捷键提示；支持 A/1 选答、Enter 提交与下题、←/→ 切题、S 标不确定、C 开关法典抽屉', async () => {
    const qs = [makeObjectiveQuestion('q_hk_1', 'A'), makeObjectiveQuestion('q_hk_2', 'B')];
    await db.questions.bulkPut(qs);

    const { session } = await startSession({
      mode: 'practice',
      count: 2,
      policy: 'all-or-nothing',
      instantFeedback: true,
      questionIds: qs.map((q) => q.id),
    });

    const router = createMemoryRouter(routeObjects, {
      initialEntries: [`/practice/session/${session.id}`],
    });
    render(<RouterProvider router={router} />);

    // 宽屏常驻右侧栏（md:flex）：含答题卡网格与快捷键提示
    const sidebar = await screen.findByTestId('practice-desktop-sidebar');
    expect(sidebar.className).toContain('md:flex');
    expect(within(sidebar).getByText('键盘快捷键')).toBeInTheDocument();
    expect(within(sidebar).getByRole('button', { name: /第 2 题/ })).toBeInTheDocument();

    // S 键快速标记「不确定 ?」
    fireEvent.keyDown(window, { key: 's' });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /不确定/ })).toHaveAttribute('aria-pressed', 'true'),
    );

    // C 键一键切换打开/关闭法典抽屉
    fireEvent.keyDown(window, { key: 'c' });
    expect(await screen.findByRole('dialog', { name: '考场法典速查' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'c' });
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: '考场法典速查' })).not.toBeInTheDocument(),
    );

    // 按 A 选中第 1 个选项 → 按 Enter 提交 → 再按 Space 进入第 2 题
    fireEvent.keyDown(window, { key: 'a' });
    expect(screen.getByRole('button', { name: '确认提交' })).toBeEnabled();
    fireEvent.keyDown(window, { key: 'Enter' });
    await screen.findByRole('button', { name: '下一题' });

    fireEvent.keyDown(window, { key: ' ', code: 'Space' });
    expect(await screen.findByText('2/2')).toBeInTheDocument();

    // 按 ArrowLeft 切回第 1 题
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(await screen.findByText('1/2')).toBeInTheDocument();
  });

  it('焦点位于主观题 TEXTAREA 时屏蔽全局快捷键，避免打字误触', async () => {
    const now = Date.now();
    const subj = questionSchema.parse({
      id: 'q_hk_subj',
      bankId: 'bank_hotkey',
      subjectId: 'civil-law',
      type: 'subjective',
      stem: '请简述善意取得的构成要件。',
      options: [],
      answerKeys: [],
      analysis: '民法典第311条。',
      rubric: {
        maxScore: 6,
        points: [
          {
            id: 'p1',
            dimension: 'conclusion',
            label: '明确善意取得结论',
            keywords: ['善意取得'],
            maxScore: 2,
            lossReason: '未给出明确结论',
          },
          {
            id: 'p2',
            dimension: 'basis',
            label: '援引民法典第311条',
            keywords: ['311'],
            maxScore: 2,
            lossReason: '未写明法条依据',
          },
          {
            id: 'p3',
            dimension: 'analysis',
            label: '逐项结合案情分析三要件',
            keywords: ['善意', '交付'],
            maxScore: 2,
            lossReason: '未展开案情涵摄',
          },
        ],
      },
      sourceIds: ['src_hotkey'],
      status: 'active',
      reviewStatus: 'reviewed',
      createdAt: now,
      updatedAt: now,
    });
    await db.questions.put(subj);

    const { session } = await startSession({
      mode: 'practice',
      count: 1,
      policy: 'all-or-nothing',
      instantFeedback: true,
      questionIds: [subj.id],
    });

    const router = createMemoryRouter(routeObjects, {
      initialEntries: [`/practice/session/${session.id}`],
    });
    render(<RouterProvider router={router} />);

    const textarea = (await screen.findByRole('textbox')) as HTMLTextAreaElement;
    textarea.focus();
    expect(document.activeElement).toBe(textarea);

    // 焦点在 TEXTAREA 内按 C 和 S 不得打开法典抽屉或误标不确定
    fireEvent.keyDown(textarea, { key: 'c' });
    fireEvent.keyDown(textarea, { key: 's' });

    expect(screen.queryByRole('dialog', { name: '考场法典速查' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /不确定/ })).toHaveAttribute('aria-pressed', 'false');
  });
});
