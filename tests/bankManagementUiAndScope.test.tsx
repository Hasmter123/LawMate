import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ImportPanel } from '@/components/import/ImportPanel';
import { QuestionBankManager } from '@/components/import/QuestionBankManager';
import { db } from '@/db/db';
import {
  PRACTICE_SCOPE_STORAGE_KEY,
  focusPracticeScopeOnLatest,
  loadPracticeScope,
  reconcilePracticeScope,
  savePracticeScope,
} from '@/domain/practiceScope';
import { importBank } from '@/importers/questionBank';
import PracticeHub from '@/pages/PracticeHub';
import {
  LEGACY_DEFAULT_BANK_ID,
  LEGACY_DEFAULT_BANK_NAME,
  QUESTION_BANK_SPEC,
  QUESTION_BANK_SPEC_VERSION,
  questionSchema,
} from '@/schemas';
import { createAtomicCardFromQuestion, submitCardReview } from '@/useCases/review';

function makeRawBank(title: string, idPrefix: string, subjectId = 'civil-law', stemTag = idPrefix) {
  return {
    spec: QUESTION_BANK_SPEC,
    specVersion: QUESTION_BANK_SPEC_VERSION,
    meta: { title },
    sources: [
      {
        id: `src_${idPrefix}`,
        kind: 'textbook',
        title: `${title} 来源`,
        reliability: 4,
      },
    ],
    questions: [
      {
        id: `q_${idPrefix}_1`,
        subjectId,
        type: 'single',
        stem: `${title}（${stemTag}）第一题题干`,
        options: [
          { key: 'A', text: '选项甲' },
          { key: 'B', text: '选项乙' },
        ],
        answerKeys: ['A'],
        analysis: '民法典第143条规定民事法律行为有效条件。',
        sourceIds: [`src_${idPrefix}`],
      },
      {
        id: `q_${idPrefix}_2`,
        subjectId,
        type: 'multi',
        stem: `${title}（${stemTag}）第二题多选题干`,
        options: [
          { key: 'A', text: '选项丙' },
          { key: 'B', text: '选项丁' },
          { key: 'C', text: '选项戊' },
        ],
        answerKeys: ['A', 'B'],
        analysis: '民法典第172条规定表见代理。',
        sourceIds: [`src_${idPrefix}`],
      },
    ],
  };
}

beforeEach(async () => {
  window.localStorage.removeItem(PRACTICE_SCOPE_STORAGE_KEY);
  await db.open();
  await Promise.all([
    db.question_banks.clear(),
    db.questions.clear(),
    db.sources.clear(),
    db.importBatches.clear(),
    db.cards.clear(),
    db.reviewLogs.clear(),
    db.wrongItems.clear(),
    db.sessions.clear(),
    db.attempts.clear(),
  ]);
});

afterEach(async () => {
  cleanup();
  window.localStorage.removeItem(PRACTICE_SCOPE_STORAGE_KEY);
  await Promise.all([
    db.question_banks.clear(),
    db.questions.clear(),
    db.sources.clear(),
    db.importBatches.clear(),
    db.cards.clear(),
    db.reviewLogs.clear(),
    db.wrongItems.clear(),
    db.sessions.clear(),
    db.attempts.clear(),
  ]);
});

describe('Step 4：题库导入绑定、题库管理抽屉与刷题范围筛选', () => {
  it('practiceScope 持久化与删库后失效筛选态安全回退', () => {
    savePracticeScope({
      scope: 'selected',
      selectedBankIds: ['bank_a', 'bank_b'],
      unattemptedOnly: true,
    });
    expect(loadPracticeScope()).toEqual({
      scope: 'selected',
      selectedBankIds: ['bank_a', 'bank_b'],
      unattemptedOnly: true,
    });

    // 删除 bank_a 后，仅剩 bank_b，保持 selected
    const afterOne = reconcilePracticeScope(['bank_b'], 'bank_a');
    expect(afterOne.scope).toBe('selected');
    expect(afterOne.selectedBankIds).toEqual(['bank_b']);

    // 删除最后一个选中的 bank_b，但还有 bank_c，回退到 latest
    const afterAllSelected = reconcilePracticeScope(['bank_c'], 'bank_b');
    expect(afterAllSelected.scope).toBe('latest');
    expect(afterAllSelected.selectedBankIds).toEqual([]);

    // 没有任何剩余题库时回退到 all
    savePracticeScope({ scope: 'selected', selectedBankIds: ['bank_c'], unattemptedOnly: false });
    const afterEmpty = reconcilePracticeScope([], 'bank_c');
    expect(afterEmpty.scope).toBe('all');

    // 导入新库后自动切回 latest
    const focused = focusPracticeScopeOnLatest();
    expect(focused.scope).toBe('latest');
  });

  it('ImportPanel 支持同名题库拦截提示、作为独立副本导入并自动切换范围到最新题库', async () => {
    // 预先存在一个同名题库「民法冲刺」
    await importBank(makeRawBank('民法冲刺', 'existing', 'civil-law'), {
      bankName: '民法冲刺',
      now: 1000,
    });
    savePracticeScope({ scope: 'all', selectedBankIds: [], unattemptedOnly: false });

    const onImported = vi.fn();
    render(<ImportPanel onImported={onImported} />);

    // 打开粘贴 JSON 区域并预检一个新文件
    fireEvent.click(screen.getByRole('button', { name: '粘贴 JSON' }));
    const textarea = screen.getByPlaceholderText(/把题库 JSON 整段贴进来/);
    fireEvent.change(textarea, {
      target: { value: JSON.stringify(makeRawBank('民法冲刺', 'dup', 'civil-law')) },
    });
    fireEvent.click(screen.getByRole('button', { name: '解析并预检' }));

    // 确认导入按钮出现后点击，应触发同名冲突提示而不是静默覆盖
    const confirmBtn = await screen.findByRole('button', { name: /确认导入（2 题）/ });
    fireEvent.click(confirmBtn);

    expect(await screen.findByText(/本地已存在同名题库「民法冲刺」/)).toBeTruthy();

    // 选择「作为独立副本导入」
    fireEvent.click(screen.getByRole('button', { name: '作为独立副本导入' }));

    await waitFor(() => {
      expect(onImported).toHaveBeenCalledWith('已导入「民法冲刺」共 2 题，可直接开练');
    });

    // 两个同名题库各自独立存在于 question_banks（唯一 bankId，无覆盖）
    const banks = await db.question_banks.toArray();
    expect(banks).toHaveLength(2);
    expect(new Set(banks.map((b) => b.id)).size).toBe(2);
    // 刷题范围已自动切回 latest
    expect(loadPracticeScope().scope).toBe('latest');
  });

  it('QuestionBankManager 展示历史迁移/最近导入标签，并用默认不勾选的复选框执行级联删除与筛选清理', async () => {
    // 放入历史默认题库 + 最新导入题库
    await db.question_banks.put({
      id: LEGACY_DEFAULT_BANK_ID,
      name: LEGACY_DEFAULT_BANK_NAME,
      importedAt: 1000,
      questionCount: 1,
      category: '刑法',
      isLegacy: true,
    });
    await db.questions.put(
      questionSchema.parse({
        id: 'q_legacy_ui',
        bankId: LEGACY_DEFAULT_BANK_ID,
        subjectId: 'criminal-law',
        type: 'single',
        stem: '历史题干',
        options: [
          { key: 'A', text: '甲' },
          { key: 'B', text: '乙' },
        ],
        answerKeys: ['A'],
        sourceIds: ['src_legacy'],
        status: 'active',
        reviewStatus: 'reviewed',
        createdAt: 1000,
        updatedAt: 1000,
      }),
    );

    const latest = await importBank(makeRawBank('民法真题', 'adm', 'civil-law'), {
      fileName: '民法真题.json',
      now: 5000,
    });
    const qAdm = (await db.questions.get('q_adm_1'))!;
    const { card } = await createAtomicCardFromQuestion({ question: qAdm });
    await submitCardReview({ card, rating: 2, now: 6000 });

    // 模拟当前刷题筛选器正选中这个即将被删的题库
    savePracticeScope({
      scope: 'selected',
      selectedBankIds: [latest.bankId!],
      unattemptedOnly: false,
    });

    render(<QuestionBankManager open={true} onClose={() => {}} />);

    expect(await screen.findByText('民法真题')).toBeTruthy();
    expect(screen.getByText('最近导入')).toBeTruthy();
    expect(screen.getByText('历史迁移')).toBeTruthy();

    // 点击第一个题库（行政法真题）的删除按钮
    const deleteButtons = screen.getAllByRole('button', { name: '删除' });
    fireEvent.click(deleteButtons[0]!);

    // 确认框展示默认不勾选的复选框
    const checkbox = (await screen.findByRole('checkbox')) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    expect(screen.getByText(/同时删除关联的/)).toBeTruthy();

    // 不勾选直接确认删除 -> 保留记忆卡并解除关联，且清理失效筛选器
    fireEvent.click(screen.getByRole('button', { name: '确认级联删除' }));

    await waitFor(async () => {
      expect(await db.question_banks.get(latest.bankId!)).toBeUndefined();
    });
    const keptCard = await db.cards.get(card.id);
    expect(keptCard).toBeDefined();
    expect(keptCard?.sourceQuestionId).toBeNull();
    expect(keptCard?.refType).toBe('knowledge');
    // 筛选器自动回退到 latest，不再持有已删 bankId
    const nextScope = loadPracticeScope();
    expect(nextScope.scope).toBe('latest');
    expect(nextScope.selectedBankIds).toEqual([]);
  });

  it('PracticeHub 实时联动刷题范围/题型/仅练未刷计数，并在 0 题时禁用按钮给出明确提示', async () => {
    const bank1 = await importBank(makeRawBank('民法一卷', 'c1', 'civil-law'), {
      fileName: '民法一卷.json',
      now: 1000,
    });
    const bank2 = await importBank(makeRawBank('刑法二卷', 'c2', 'criminal-law'), {
      fileName: '刑法二卷.json',
      now: 2000,
    });
    expect(bank1.bankId).toBeTruthy();
    expect(bank2.bankId).toBeTruthy();

    // 把最新题库（刑法二卷）里的 2 道题全部标为已刷
    await db.questions.update('q_c2_1', {
      attemptCount: 1,
      stats: { attempts: 1, correct: 1, lastAnsweredAt: 2500 },
    });
    await db.questions.update('q_c2_2', {
      attemptCount: 1,
      stats: { attempts: 1, correct: 0, lastAnsweredAt: 2600 },
    });

    render(
      <MemoryRouter>
        <PracticeHub />
      </MemoryRouter>,
    );

    // 默认锁定「最近导入」（刑法二卷 2 题），顶部按钮实时显示 2 题
    expect(await screen.findByRole('button', { name: /开始刷题（2 题）/ })).toBeTruthy();

    // 打开「组卷」抽屉
    fireEvent.click(screen.getByRole('button', { name: '组卷' }));

    // 勾选「仅练未刷新题」-> 最新题库已全刷完 -> 命中 0 题，主按钮禁用并提示关闭仅练未刷
    const unattemptedCheckbox = screen.getByRole('checkbox', { name: /仅练未刷新题/ });
    fireEvent.click(unattemptedCheckbox);

    await waitFor(() => {
      const zeroButtons = screen.getAllByRole('button', { name: /开始刷题（0 题）/ });
      expect(zeroButtons.length).toBeGreaterThan(0);
      zeroButtons.forEach((btn) => expect((btn as HTMLButtonElement).disabled).toBe(true));
    });
    expect(screen.getByText(/当前题库已全部刷完，可关闭「仅练未刷」或切换其他题库/)).toBeTruthy();

    // 切换为「全部本地题库」+ 保持「仅练未刷新题」 -> 民法一卷的 2 道新题命中
    fireEvent.click(screen.getByRole('radio', { name: /全部本地题库/ }));
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: /开始刷题（2 题）/ }).length).toBeGreaterThan(0);
    });

    // 再叠加题型筛选「单选题」 -> 仅剩 1 题
    fireEvent.click(screen.getByRole('button', { name: '单选题' }));
    await waitFor(() => {
      expect(screen.getAllByRole('button', { name: /开始刷题（1 题）/ }).length).toBeGreaterThan(0);
    });

    // 状态已持久化到 localStorage
    expect(loadPracticeScope()).toEqual({
      scope: 'all',
      selectedBankIds: [],
      unattemptedOnly: true,
    });
  });
});
