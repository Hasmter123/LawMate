/**
 * 章节覆盖守门测试。
 *
 * 目的：章节是练习筛选和统计的坐标。一旦有题目漏了 chapterId，或写了个不存在的 chapterId，
 * 界面上就会出现"点了这一章却抽不到题"或者"题目凭空消失"——比报错更难查。
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { CHAPTERS } from '@shared/constants';
import { questionBankSchema } from '@/schemas';

const DIR = path.resolve(process.cwd(), 'seed/simulated');
const FILES = readdirSync(DIR).filter((f) => f.endsWith('.json') && f !== 'all-subjects.json');

function allQuestions() {
  return FILES.flatMap((f) => {
    const bank = questionBankSchema.parse(JSON.parse(readFileSync(path.join(DIR, f), 'utf8')));
    return bank.questions.map((q) => ({ file: f, q }));
  });
}

describe('章节覆盖', () => {
  it('每条模拟题都有章节，且章节属于该科目', () => {
    for (const { file, q } of allQuestions()) {
      expect(q.chapterId, `${file} 中的 ${q.id} 没有 chapterId`).toBeTruthy();
      const codes = (CHAPTERS[q.subjectId] ?? []).map((c) => c.code);
      expect(codes, `${q.id} 的章节 ${q.chapterId} 不属于 ${q.subjectId}`).toContain(q.chapterId);
    }
  });

  it('每个章节至少有一题，不留空章', () => {
    const seen = new Set(allQuestions().map(({ q }) => q.chapterId));
    for (const [subject, list] of Object.entries(CHAPTERS)) {
      for (const c of list) {
        expect(seen.has(c.code), `${subject} 的章节 ${c.code}（${c.name}）没有题`).toBe(true);
      }
    }
  });

  it('章节 code 全局唯一', () => {
    const codes = Object.values(CHAPTERS).flat().map((c) => c.code);
    expect(new Set(codes).size).toBe(codes.length);
  });
});
