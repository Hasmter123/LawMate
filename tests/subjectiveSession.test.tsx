/**
 * 主观题作答页（PracticeSession）端到端守门测试：UI 点击 → recordAnswer → IndexedDB。
 *
 * 守住 docs/04-评分规则.md 第 6 节与 ADR-0012 的判分语义：
 * - 「跳过」传 []，unanswered，不进错题集；
 * - 提交作答 → 自评 → 一个点都没命中 = emptyVerdicts，wrong，进错题集；
 * - 两者不得混用；
 * - 争议点改判留痕 disputedOverride 且分数变化；
 * - 作答原文不落库。
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { db } from '@/db/db';
import { importBank } from '@/importers/questionBank';
import { routeObjects } from '@/routes';
import { startSession } from '@/useCases/practice';

const QUESTION_ID = 'q_subj_civ_001';
const DRAFT_TEXT = '丙尚未取得所有权，因为占有改定不满足善意取得的交付要件。';

async function clearAll() {
  await Promise.all([
    db.questions.clear(),
    db.sources.clear(),
    db.importBatches.clear(),
    db.sessions.clear(),
    db.attempts.clear(),
    db.wrongItems.clear(),
  ]);
}

async function openSession() {
  const { session } = await startSession({
    mode: 'practice',
    count: 1,
    policy: 'all-or-nothing',
    instantFeedback: true,
    questionIds: [QUESTION_ID],
  });
  const router = createMemoryRouter(routeObjects, {
    initialEntries: [`/practice/session/${session.id}`],
  });
  render(<RouterProvider router={router} />);
  await screen.findByLabelText(/主观题作答/);
  return session;
}

beforeEach(async () => {
  await db.open();
  await clearAll();
  const raw: unknown = JSON.parse(
    readFileSync(path.resolve(process.cwd(), 'seed', 'subjective-cases.json'), 'utf8'),
  );
  const res = await importBank(raw, { fileName: 'subjective-cases.json' });
  expect(res.report.tally.invalid).toBe(0);
});

afterEach(async () => {
  await clearAll();
});

describe('主观题作答页', () => {
  it('主观题显示 textarea 与专属按钮文案，不渲染选项列表', async () => {
    await openSession();
    expect(screen.getByRole('textbox')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '进入逐点自评' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '提交本题' })).not.toBeInTheDocument();
  });

  it('点「跳过」=> unanswered，不写错题集，rubricVerdicts 为 []', async () => {
    const session = await openSession();
    fireEvent.click(screen.getByRole('button', { name: '跳过' }));

    await waitFor(async () => expect(await db.attempts.count()).toBe(1));
    const attempt = (await db.attempts.toArray())[0]!;
    expect(attempt.sessionId).toBe(session.id);
    expect(attempt.verdict).toBe('unanswered');
    expect(attempt.rubricVerdicts).toEqual([]);
    expect(await db.wrongItems.count()).toBe(0);
    // 结果页之外，作答页也应明确提示“未作答”，而不是“全部未中”
    expect(await screen.findByText(/本题未作答：不计分，也不进错题集/)).toBeInTheDocument();
  });

  it('作答后进入自评、一个点都没命中 => emptyVerdicts => wrong 并进错题集；作答原文不落库', async () => {
    await openSession();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: DRAFT_TEXT } });
    fireEvent.click(screen.getByRole('button', { name: '进入逐点自评' }));
    fireEvent.click(await screen.findByRole('button', { name: '提交自评结果' }));

    await waitFor(async () => expect(await db.attempts.count()).toBe(1));
    const attempt = (await db.attempts.toArray())[0]!;
    expect(attempt.verdict).toBe('wrong');
    expect(attempt.scoreAwarded).toBe(0);
    // 逐点记录是完整的（6 个采分点），且全部为 miss —— 与“跳过”的 [] 严格区分
    expect(attempt.rubricVerdicts).toHaveLength(6);
    expect(attempt.rubricVerdicts.every((v) => v.hit === 'miss' && v.score === 0)).toBe(true);

    const wrong = await db.wrongItems.toArray();
    expect(wrong).toHaveLength(1);
    expect(wrong[0]!.questionId).toBe(QUESTION_ID);

    // 作答原文不落库：任何表里都不应出现这段文字
    const dump = JSON.stringify({
      attempts: await db.attempts.toArray(),
      sessions: await db.sessions.toArray(),
      wrongItems: await db.wrongItems.toArray(),
      questions: await db.questions.toArray(),
    });
    expect(dump).not.toContain(DRAFT_TEXT);
  });

  it('争议点未中时给出改判入口；按争议口径改判后留痕 disputedOverride 且分数上升', async () => {
    await openSession();
    fireEvent.click(screen.getByRole('button', { name: '进入逐点自评' }));
    await screen.findByTestId('rubric-panel');

    // 初始全未中 => 小计 0 分
    expect(within(screen.getByTestId('rubric-panel')).getAllByText(/0 \/ 10 分/).length).toBeGreaterThan(0);

    // 通说下“折中说”为 full：第一个替代观点
    const overrideButtons = screen.getAllByRole('button', { name: '切换至此口径' });
    expect(overrideButtons.length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('当前计分口径：否定说（通说）')).toBeInTheDocument();
    fireEvent.click(overrideButtons[0]!);
    expect(await screen.findByText('已按争议口径改判')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '提交自评结果' }));
    await waitFor(async () => expect(await db.attempts.count()).toBe(1));
    const attempt = (await db.attempts.toArray())[0]!;
    const disputed = attempt.rubricVerdicts.find((v) => v.pointId === 'civ-c1')!;
    expect(disputed.disputedOverride).toBe(true);
    expect(disputed.hit).toBe('hit');
    expect(disputed.score).toBe(2);
    // 其余点仍是 miss，且未被标记改判
    expect(
      attempt.rubricVerdicts.filter((v) => v.pointId !== 'civ-c1').every((v) => !v.disputedOverride),
    ).toBe(true);
    expect(attempt.verdict).toBe('partial');
    expect(attempt.scoreAwarded).toBeCloseTo(0.2, 6);
  });

  it('主观题案情完整渲染无截断、标疑栏默认收纳、自评初始待评去噪且支持我的草稿悬浮对照', async () => {
    await openSession();

    // 1. 案情材料 222 字完整展示（无 max-h-48 截断），草稿框禁止原生拖拽角标
    const materialRegion = screen.getByRole('region', { name: '案情材料' });
    expect(materialRegion.textContent).toContain('付清全款');
    expect(materialRegion.textContent).toContain('此时相机仍在乙手中');
    expect(screen.getByRole('textbox').className).toContain('resize-none');

    // 2. 标疑收纳栏默认收起，点「标疑」展开独立一行，点「取消」收起
    expect(screen.queryByRole('group', { name: '主观题标疑状态栏' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '标疑' }));
    const tray = screen.getByRole('group', { name: '主观题标疑状态栏' });
    expect(within(tray).getByRole('button', { name: '旧法过时' })).toBeInTheDocument();
    expect(within(tray).getByRole('button', { name: '学说争议' })).toBeInTheDocument();
    expect(within(tray).getByRole('button', { name: '题干存疑' })).toBeInTheDocument();
    fireEvent.click(within(tray).getByRole('button', { name: '取消' }));
    expect(screen.queryByRole('group', { name: '主观题标疑状态栏' })).not.toBeInTheDocument();

    // 3. 输入草稿进入自评：默认中性「待评」态不展失分原因，顶部可一键展开「我的草稿」对照
    fireEvent.change(screen.getByRole('textbox'), { target: { value: DRAFT_TEXT } });
    fireEvent.click(screen.getByRole('button', { name: '进入逐点自评' }));
    await screen.findByTestId('rubric-panel');

    expect(screen.getAllByText('待评').length).toBe(6);
    expect(screen.queryByText('失分原因：')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /我的草稿/ }));
    expect(screen.getByTestId('rubric-draft-preview')).toHaveTextContent(DRAFT_TEXT);

    // 4. 手动选定某点「未中」后，仅该点展开失分原因
    const missButtons = screen.getAllByRole('button', { name: '未中' });
    fireEvent.click(missButtons[0]!);
    expect(screen.getAllByText('失分原因：').length).toBe(1);
  });
});
