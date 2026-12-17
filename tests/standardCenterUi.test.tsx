import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ImportPanel } from '@/components/import/ImportPanel';
import { db } from '@/db/db';
import Codex from '@/pages/Codex';
import syntheticPack from './fixtures/synthetic-standard-pack.json';

beforeEach(async () => {
  await db.open();
  await Promise.all([
    db.questions.clear(),
    db.question_banks.clear(),
    db.sources.clear(),
    db.importBatches.clear(),
    db.cards.clear(),
    db.knowledge_standards.clear(),
    db.audit_queue.clear(),
  ]);
});

afterEach(() => {
  cleanup();
});

describe('Commit 3：导入安检浮层、异常待审抽屉与法典标准库只读检索', () => {
  it('ImportPanel 支持粘贴导入标准包 JSON 并一键派生 SM-2 记忆卡', async () => {
    render(<ImportPanel />);

    fireEvent.click(screen.getByRole('button', { name: '粘贴 JSON' }));
    const textarea = screen.getByPlaceholderText(/把题库 JSON 整段贴进来/);
    fireEvent.change(textarea, { target: { value: JSON.stringify(syntheticPack) } });
    fireEvent.click(screen.getByRole('button', { name: '解析并预检' }));

    expect(await screen.findByTestId('standard-pack-preview')).toBeTruthy();
    expect(screen.getByText('测试合成包')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /确认导入标准包/ }));

    await waitFor(async () => {
      expect(await db.knowledge_standards.count()).toBe(2);
    });

    const deriveBtn = await screen.findByRole('button', { name: '生成 / 刷新 SM-2 记忆卡' });
    fireEvent.click(deriveBtn);

    await waitFor(async () => {
      expect(await db.cards.count()).toBe(3);
    });
  });

  it('题库预检展示本地安检报告（默认折叠），导入后可在异常待审抽屉放行', async () => {
    const bankWithIssue = {
      spec: 'lawmate.questionbank',
      specVersion: 1,
      meta: { title: '安检UI测试题库', subjectCode: 'civil-law' },
      sources: [{ id: 'src_2024', kind: 'exam_system', title: '2024年真题' }],
      questions: [
        {
          id: 'q_ui_audit_1',
          subjectId: 'civil-law',
          type: 'single',
          stem: '甲乙订立买卖合同后，根据合同法规定乙应当',
          options: [
            { key: 'A', text: '按约定履行', explain: '' },
            { key: 'B', text: '任意毁约', explain: '' },
          ],
          answerKeys: ['A'],
          analysis: '依据旧《合同法》分析。',
          sourceIds: ['src_2024'],
        },
      ],
    };

    render(<ImportPanel />);

    fireEvent.click(screen.getByRole('button', { name: '粘贴 JSON' }));
    fireEvent.change(screen.getByPlaceholderText(/把题库 JSON 整段贴进来/), {
      target: { value: JSON.stringify(bankWithIssue) },
    });
    fireEvent.click(screen.getByRole('button', { name: '解析并预检' }));

    const reportCard = await screen.findByTestId('audit-report-card');
    expect(reportCard.textContent).toContain('本地安检报告');
    const toggleBtn = screen.getByRole('button', { name: /查看异常明细/ });
    fireEvent.click(toggleBtn);
    expect(screen.getByText(/题干\/解析残缺/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /确认导入/ }));

    await waitFor(async () => {
      expect(await db.audit_queue.count()).toBeGreaterThanOrEqual(2);
    });

    // 打开异常待审抽屉并放行第一条
    fireEvent.click(screen.getByRole('button', { name: /异常待审/ }));
    expect(await screen.findByTestId('audit-queue-sheet')).toBeTruthy();

    const resolveButtons = await screen.findAllByRole('button', { name: '放行' });
    fireEvent.click(resolveButtons[0]!);

    await waitFor(async () => {
      const resolved = (await db.audit_queue.toArray()).filter((r) => r.status === 'resolved');
      expect(resolved.length).toBeGreaterThanOrEqual(1);
    });
  });

  it('法典页「标准」Tab 支持只读检索、打开标准抽屉并幂等派生 SM-2 记忆卡', async () => {
    const now = 1_760_300_000_000;
    await db.knowledge_standards.bulkPut(
      syntheticPack.standards.map((s) => ({
        ...s,
        packId: syntheticPack.meta.packId,
        packVersion: syntheticPack.meta.version,
        subjectId: 'criminal-law' as const,
        topic: syntheticPack.meta.topic,
        domain: s.domain as 'exam' | 'academic',
        verificationStatus: 'draft' as const,
        effectiveStatus: 'in_force' as const,
        status: 'active' as const,
        statutoryBasis: s.statutoryBasis ?? '',
        lawCitations: (s.lawCitations ?? []).map((c) => ({
          ...c,
          effectiveStatus: 'in_force' as const,
          note: c.note ?? '',
        })),
        alternativeViews: s.alternativeViews.map((v) => ({
          ...v,
          credit: v.credit as 'full' | 'partial' | 'none',
          note: v.note ?? '',
        })),
        createdAt: now,
        updatedAt: now,
      })),
    );

    render(
      <MemoryRouter initialEntries={['/knowledge?tab=standards']}>
        <Codex />
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('codex-standards-list')).toBeTruthy();
    const cardBtn = await screen.findByText(/\[测试样例\] 特殊防卫适用条件/);
    fireEvent.click(cardBtn);

    const drawer = await screen.findByTestId('standard-drawer');
    expect(drawer.textContent).toContain('学说争议与替代口径');

    fireEvent.click(screen.getByRole('button', { name: '加入 / 刷新 SM-2 记忆卡' }));

    await waitFor(async () => {
      expect(await db.cards.count()).toBe(2);
    });
  });
});
