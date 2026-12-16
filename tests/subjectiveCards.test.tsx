import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { db } from '@/db/db';
import { emptyVerdicts, scoreRubric } from '@/domain/rubric';
import { buildSubjectiveCards, makeSubjectiveCardId } from '@/domain/subjectiveCards';
import { importBank } from '@/importers/questionBank';
import { routeObjects } from '@/routes';
import type { Question, Source } from '@/schemas';
import { startSession } from '@/useCases/practice';
import { createSubjectiveCards } from '@/useCases/subjectiveCards';

const SEED_PATH = path.resolve(process.cwd(), 'seed', 'subjective-cases.json');

async function clearAll() {
  await Promise.all([
    db.questions.clear(),
    db.sources.clear(),
    db.importBatches.clear(),
    db.sessions.clear(),
    db.attempts.clear(),
    db.wrongItems.clear(),
    db.cards.clear(),
    db.reviewLogs.clear(),
  ]);
}

async function seedSubjective(): Promise<{ question: Question; sources: Source[] }> {
  const raw: unknown = JSON.parse(readFileSync(SEED_PATH, 'utf8'));
  await importBank(raw, { fileName: 'subjective-cases.json' });
  const question = (await db.questions.get('q_subj_civ_001'))!;
  const rawSources = await db.sources.bulkGet(question.sourceIds);
  const sources = rawSources.filter((s): s is Source => s !== undefined);
  return { question, sources };
}

beforeEach(async () => {
  await db.open();
  await clearAll();
});

afterEach(async () => {
  await clearAll();
});

describe('buildSubjectiveCards（纯函数三段论制卡）', () => {
  it('仅针对未满分的缺失段落生成独立记忆卡，正面含设问摘要与段落名，背面含采分点与法条引用', async () => {
    const { question, sources } = await seedSubjective();
    const rubric = question.rubric!;

    // 让 basis 满分，conclusion 和 analysis 失分
    const verdicts = rubric.points.map((p) =>
      p.dimension === 'basis'
        ? { pointId: p.id, hit: 'hit' as const, score: p.maxScore, disputedOverride: false }
        : { pointId: p.id, hit: 'miss' as const, score: 0, disputedOverride: false },
    );
    const result = scoreRubric(rubric, verdicts);

    const cards = buildSubjectiveCards({ question, scoreResult: result, sources, now: 1700000000000 });
    expect(cards.map((c) => c.id)).toEqual([
      makeSubjectiveCardId(question.id, 'analysis'),
      makeSubjectiveCardId(question.id, 'conclusion'),
    ]);
    expect(cards[0]!.front).toContain('小前提 · 案情涵摄与分析');
    expect(cards[0]!.front).toContain('4月20日时');
    expect(cards[0]!.back).toContain('对应法条引用');
    expect(cards[0]!.back).toContain('民法典第228条');
    expect(cards[1]!.front).toContain('结论 · 核心判断');
    expect(cards.every((c) => c.state === 'new' && c.ease === 2.5)).toBe(true);
  });

  it('三段全部命中时生成 1 张精简版「三段论要点总卡」', async () => {
    const { question, sources } = await seedSubjective();
    const rubric = question.rubric!;
    const allHit = rubric.points.map((p) => ({
      pointId: p.id,
      hit: 'hit' as const,
      score: p.maxScore,
      disputedOverride: false,
    }));
    const result = scoreRubric(rubric, allHit);

    const cards = buildSubjectiveCards({ question, scoreResult: result, sources, now: 1700000000000 });
    expect(cards).toHaveLength(1);
    expect(cards[0]!.id).toBe(makeSubjectiveCardId(question.id, 'summary'));
    expect(cards[0]!.front).toContain('三段论要点总卡');
    expect(cards[0]!.back).toContain('大前提 · 法条与规则');
    expect(cards[0]!.back).toContain('小前提 · 案情涵摄与分析');
    expect(cards[0]!.back).toContain('结论 · 核心判断');
  });
});

describe('createSubjectiveCards（幂等去重）', () => {
  it('按题目 ID + 段落标识去重，重复制卡与部分重叠均准确返回已生成与跳过张数', async () => {
    const { question, sources } = await seedSubjective();
    const rubric = question.rubric!;

    // 第一次：仅 conclusion 失分 -> 生成 1 张
    const v1 = rubric.points.map((p) =>
      p.dimension === 'conclusion'
        ? { pointId: p.id, hit: 'miss' as const, score: 0, disputedOverride: false }
        : { pointId: p.id, hit: 'hit' as const, score: p.maxScore, disputedOverride: false },
    );
    const res1 = await createSubjectiveCards({
      question,
      scoreResult: scoreRubric(rubric, v1),
      sources,
      now: 1000,
    });
    expect(res1.created).toBe(1);
    expect(res1.skipped).toBe(0);
    expect(res1.message).toBe('已生成 1 张（跳过 0 张已存在）');

    // 第二次：全部失分（3 段）-> 其中 conclusion 已存在被跳过，新增其余 2 张
    const res2 = await createSubjectiveCards({
      question,
      scoreResult: scoreRubric(rubric, emptyVerdicts(rubric)),
      sources,
      now: 2000,
    });
    expect(res2.created).toBe(2);
    expect(res2.skipped).toBe(1);
    expect(res2.message).toBe('已生成 2 张（跳过 1 张已存在）');
    expect(await db.cards.count()).toBe(3);

    // 第三次：再次点击 -> 全部跳过
    const res3 = await createSubjectiveCards({
      question,
      scoreResult: scoreRubric(rubric, emptyVerdicts(rubric)),
      sources,
      now: 3000,
    });
    expect(res3.created).toBe(0);
    expect(res3.skipped).toBe(3);
    expect(res3.message).toBe('已生成 0 张（跳过 3 张已存在）');
    expect(await db.cards.count()).toBe(3);
  });
});

describe('PracticeSession 主观题自评后制卡与复习中心衔接', () => {
  it('自评提交后点击「将缺失段落制卡」生成卡片并提示，再点提示已跳过', async () => {
    await seedSubjective();
    const { session } = await startSession({
      mode: 'practice',
      count: 1,
      policy: 'all-or-nothing',
      instantFeedback: true,
      questionIds: ['q_subj_civ_001'],
    });
    const router = createMemoryRouter(routeObjects, {
      initialEntries: [`/practice/session/${session.id}`],
    });
    render(<RouterProvider router={router} />);

    await screen.findByLabelText(/主观题作答/);
    fireEvent.click(screen.getByRole('button', { name: '进入逐点自评' }));
    fireEvent.click(await screen.findByRole('button', { name: '提交自评结果' }));

    const makeCardBtn = await screen.findByRole('button', { name: '将缺失段落制卡' });
    fireEvent.click(makeCardBtn);
    expect(await screen.findByText('已生成 3 张（跳过 0 张已存在）')).toBeInTheDocument();
    await waitFor(async () => expect(await db.cards.count()).toBe(3));

    fireEvent.click(makeCardBtn);
    expect(await screen.findByText('已生成 0 张（跳过 3 张已存在）')).toBeInTheDocument();
  });
});
