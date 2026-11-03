/**
 * AI 模拟题的守门测试。
 *
 * 这批题是我（模型）生成的，不是真题。所以这里的断言比真题更严：
 * 1. 每条必须挂在 `ai_generated` 来源上——不允许伪装成教材或法条；
 * 2. 必须是 draft：没有人工核对，就绝不能进练习；
 * 3. 结构必须自洽（答案属于选项、无重复选项、有解析）。
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { db } from '@/db/db';
import { bulkSetReviewStatusByFilter } from '@/db/repos/questions';
import { importBank, preflight } from '@/importers/questionBank';
import { questionBankSchema } from '@/schemas';
import { startSession } from '@/useCases/practice';

const DIR = path.resolve(process.cwd(), 'seed/simulated');

function files(): string[] {
  return readdirSync(DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => path.join(DIR, f));
}

function load(file: string): unknown {
  return JSON.parse(readFileSync(file, 'utf8'));
}

beforeEach(async () => {
  await db.open();
  await Promise.all([
    db.questions.clear(),
    db.sources.clear(),
    db.sessions.clear(),
    db.attempts.clear(),
    db.wrongItems.clear(),
    db.importBatches.clear(),
  ]);
});

afterEach(async () => {
  await Promise.all([
    db.questions.clear(),
    db.sources.clear(),
    db.sessions.clear(),
    db.attempts.clear(),
    db.wrongItems.clear(),
    db.importBatches.clear(),
  ]);
});

describe('AI 模拟题', () => {
  it('文件符合题库规范，且总量不少于 40 题', () => {
    let total = 0;
    for (const f of files()) {
      const parsed = questionBankSchema.safeParse(load(f));
      if (!parsed.success) {
        throw new Error(`${path.basename(f)} 校验失败：${JSON.stringify(parsed.error.issues.slice(0, 3))}`);
      }
      total += parsed.data.questions.length;
    }
    expect(total).toBeGreaterThanOrEqual(40);
  });

  it('每条都声明为 AI 生成，且全部是 draft（不得伪装成真题或已核对内容）', () => {
    for (const f of files()) {
      const bank = questionBankSchema.parse(load(f));
      const aiIds = new Set(bank.sources.filter((s) => s.kind === 'ai_generated').map((s) => s.id));
      expect(aiIds.size).toBeGreaterThan(0);
      for (const q of bank.questions) {
        expect(q.sourceIds.length, `${f} 中题目无来源`).toBeGreaterThan(0);
        for (const sid of q.sourceIds) {
          const src = bank.sources.find((s) => s.id === sid);
          expect(src?.kind, `题目 ${q.stem.slice(0, 12)} 的来源不是 AI`).toBe('ai_generated');
        }
        expect(q.status).toBe('draft');
        expect(q.reviewStatus).toBe('draft');
        expect(q.analysis).toContain('AI');
      }
    }
  });

  it('结构自洽：答案属于选项、选项不重复、每题至少 2 个选项', () => {
    for (const f of files()) {
      const bank = questionBankSchema.parse(load(f));
      for (const q of bank.questions) {
        const keys = q.options.map((o) => o.key);
        expect(new Set(keys).size).toBe(keys.length);
        expect(keys.length).toBeGreaterThanOrEqual(2);
        for (const a of q.answerKeys) expect(keys).toContain(a);
        if (q.type === 'single' || q.type === 'tf') expect(q.answerKeys).toHaveLength(1);
        if (q.type === 'multi') expect(q.answerKeys.length).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it('预检全部通过，且导入后仍为待审核（此时不可练习）', async () => {
    for (const f of files()) {
      if (f.endsWith('all-subjects.json')) continue; // 合并文件与分科文件重复，只验一套
      const report = preflight(load(f), { ids: new Map(), hashes: new Set() });
      expect(report.ok).toBe(true);
      expect(report.tally.invalid).toBe(0);
      expect(report.tally.unsourced).toBe(0);
      await importBank(load(f), { fileName: path.basename(f) });
    }
    const rows = await db.questions.toArray();
    expect(rows.length).toBeGreaterThanOrEqual(40);
    expect(rows.every((q) => q.reviewStatus === 'draft')).toBe(true);

    await expect(
      startSession({ mode: 'practice', count: 5, policy: 'all-or-nothing', instantFeedback: true }),
    ).rejects.toThrow(/没有符合条件/);
  });

  it('核对之后才可练（批量审核 → 能开题）', async () => {
    const f = path.join(DIR, 'criminal-law.json');
    await importBank(load(f), { fileName: 'criminal-law.json' });
    const n = await bulkSetReviewStatusByFilter({}, 'reviewed');
    expect(n).toBeGreaterThan(0);
    const { session } = await startSession({
      mode: 'practice',
      count: 1,
      policy: 'all-or-nothing',
      instantFeedback: true,
    });
    expect(session.questionIds).toHaveLength(1);
  });
});
