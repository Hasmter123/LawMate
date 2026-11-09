/**
 * 题库 ID 全局唯一性。
 *
 * 背景：批量补题脚本早期用「科目码前两个字母」生成 id，criminal-law 与 criminal-procedure
 * 都得到 cr，合并 all-subjects 时按 id 去重，静默丢掉了 50 道刑诉题，界面上只表现为
 * 「导入后少了一半」——极难排查。这个测试把这条规则钉死。
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { questionBankSchema } from '@/schemas';

const DIR = path.resolve(process.cwd(), 'seed/simulated');
const FILES = readdirSync(DIR).filter((f) => f.endsWith('.json') && f !== 'all-subjects.json');

describe('题库 ID', () => {
  it('跨科目全局唯一', () => {
    const seen = new Map<string, string>();
    for (const f of FILES) {
      const bank = questionBankSchema.parse(JSON.parse(readFileSync(path.join(DIR, f), 'utf8')));
      for (const q of bank.questions) {
        const qid = q.id ?? '';
        expect(qid, `${f} 有题目缺少 id`).not.toBe('');
        const prev = seen.get(qid);
        expect(prev, `id ${qid} 同时出现在 ${prev ?? ''} 与 ${f}`).toBeUndefined();
        seen.set(qid, f);
      }
    }
    expect(seen.size).toBeGreaterThan(0);
  });
});
