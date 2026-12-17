/**
 * 种子题库的守门测试。
 *
 * 这不是"再测一遍导入器"，而是保证仓库里那份**真实题目数据**不会悄悄坏掉：
 * 解析失败、答案越界、选项重复、来源缺失，都会在这里被拦下。
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { db } from '@/db/db';
import { importBank, preflight } from '@/importers/questionBank';
import { questionBankSchema } from '@/schemas';
import { startSession } from '@/useCases/practice';

const SEED_DIR = path.resolve(process.cwd(), 'seed');

function seedFiles(): string[] {
  // manifest.json 是内置题库清单，不是题库文件，必须排除
  return readdirSync(SEED_DIR).filter((f) => f.endsWith('.json') && f !== 'manifest.json');
}

beforeEach(async () => {
  await db.open();
  await Promise.all([
    db.questions.clear(),
    db.sources.clear(),
    db.importBatches.clear(),
    db.sessions.clear(),
    db.attempts.clear(),
    db.wrongItems.clear(),
  ]);
});

afterEach(async () => {
  await Promise.all([
    db.questions.clear(),
    db.sources.clear(),
    db.importBatches.clear(),
    db.sessions.clear(),
    db.attempts.clear(),
    db.wrongItems.clear(),
  ]);
});

describe('种子题库文件', () => {
  it('至少有一个种子文件，且总数不少于 50 题', () => {
    const files = seedFiles();
    expect(files.length).toBeGreaterThan(0);
    const total = files.reduce((sum, f) => {
      const data: unknown = JSON.parse(readFileSync(path.join(SEED_DIR, f), 'utf8'));
      const parsed = questionBankSchema.parse(data);
      return sum + parsed.questions.length;
    }, 0);
    expect(total).toBeGreaterThanOrEqual(50);
  });

  it('每个文件都通过题库规范校验，且每题都有来源', () => {
    for (const file of seedFiles()) {
      const raw: unknown = JSON.parse(readFileSync(path.join(SEED_DIR, file), 'utf8'));
      const parsed = questionBankSchema.safeParse(raw);
      if (!parsed.success) {
        throw new Error(`${file} 校验失败：${JSON.stringify(parsed.error.issues.slice(0, 3))}`);
      }
      for (const q of parsed.data.questions) {
        expect(q.sourceIds.length, `${file} 中题目缺少来源：${q.stem.slice(0, 20)}`).toBeGreaterThan(0);
        expect(q.stem.length).toBeGreaterThan(10);
        expect(new Set(q.options.map((o) => o.key)).size).toBe(q.options.length);
        for (const k of q.answerKeys) {
          expect(q.options.map((o) => o.key)).toContain(k);
        }
      }
    }
  });

  it('预检全部通过：没有格式错误，且都能识别为新增', () => {
    for (const file of seedFiles()) {
      const raw: unknown = JSON.parse(readFileSync(path.join(SEED_DIR, file), 'utf8'));
      const report = preflight(raw, { ids: new Map(), hashes: new Set() });
      expect(report.ok, `${file} 预检未通过`).toBe(true);
      expect(report.tally.invalid, `${file} 存在格式错误的题`).toBe(0);
      expect(report.tally.create).toBe(report.tally.total);
      expect(report.tally.unsourced).toBe(0);
    }
  });

  it(
    '真实导入到空库后条数一致，重复导入不新增',
    async () => {
      let expected = 0;
      for (const file of seedFiles()) {
        const raw: unknown = JSON.parse(readFileSync(path.join(SEED_DIR, file), 'utf8'));
        const first = await importBank(raw, { fileName: file });
        expect(first.report.tally.invalid).toBe(0);
        expected += first.report.tally.create;
      }
      expect(await db.questions.count()).toBe(expected);
      expect(expected).toBeGreaterThanOrEqual(50);

      for (const file of seedFiles()) {
        const raw: unknown = JSON.parse(readFileSync(path.join(SEED_DIR, file), 'utf8'));
        const again = await importBank(raw, { fileName: file });
        expect(again.report.tally.create).toBe(0);
        expect(again.report.tally.duplicate).toBe(again.report.tally.total);
      }
      expect(await db.questions.count()).toBe(expected);
    },
    30_000,
  );

  it('导入即可练习（无审核环节）', async () => {
    const file = seedFiles()[0]!;
    const raw: unknown = JSON.parse(readFileSync(path.join(SEED_DIR, file), 'utf8'));
    await importBank(raw, { fileName: file });
    const rows = await db.questions.toArray();
    expect(rows.length).toBeGreaterThan(0);
    // 导入后均为可用状态（status=active），AI 来源未人工复核时按隔离规则置为 reviewStatus=draft
    const sources = await db.sources.toArray();
    const aiSourceIds = new Set(sources.filter((s) => s.kind === 'ai_generated').map((s) => s.id));
    expect(rows.every((q) => q.status === 'active')).toBe(true);
    expect(
      rows.every((q) => {
        const isAi = q.sourceIds.some((sid) => aiSourceIds.has(sid));
        return q.reviewStatus === (isAi ? 'draft' : 'reviewed');
      }),
    ).toBe(true);
    expect(rows.every((q) => q.reviewedAt === null && q.reviewedBy === null)).toBe(true);

    const { session } = await startSession({
      mode: 'practice',
      count: 1,
      policy: 'all-or-nothing',
      instantFeedback: true,
    });
    expect(session.questionIds).toHaveLength(1);
  });
});
