/**
 * 内置题库清单的守门测试。
 *
 * 清单里写的"多少题"必须和文件里的实际题量一致 —— 否则手机上看到的是假数字，
 * 用户按 40 题导入却只进来 37 题，这种偏差比报错更难发现。
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { questionBankSchema } from '@/schemas';

const SEED = path.resolve(process.cwd(), 'seed');

interface ManifestEntry {
  file: string;
  title: string;
  count: number;
  kind: string;
}

interface Manifest {
  version: number;
  files: ManifestEntry[];
}

const manifest = JSON.parse(readFileSync(path.join(SEED, 'manifest.json'), 'utf8')) as Manifest;

describe('内置题库清单', () => {
  it('每个条目对应的文件都存在且能通过题库规范校验', () => {
    expect(manifest.files.length).toBeGreaterThan(0);
    for (const entry of manifest.files) {
      const p = path.join(SEED, entry.file);
      expect(existsSync(p), `清单中的文件不存在：${entry.file}`).toBe(true);
      const bank = questionBankSchema.safeParse(JSON.parse(readFileSync(p, 'utf8')));
      expect(bank.success, `${entry.file} 未通过校验`).toBe(true);
    }
  });

  it('清单里的题量与文件实际题量一致', () => {
    for (const entry of manifest.files) {
      const bank = questionBankSchema.parse(JSON.parse(readFileSync(path.join(SEED, entry.file), 'utf8')));
      expect(bank.questions.length, `${entry.file} 题量不符`).toBe(entry.count);
    }
  });

  it('没有重复条目，且文件路径不出 seed 目录', () => {
    const files = manifest.files.map((e) => e.file);
    expect(new Set(files).size).toBe(files.length);
    for (const f of files) {
      expect(f.startsWith('..')).toBe(false);
      expect(path.isAbsolute(f)).toBe(false);
    }
  });

  it('真题与模拟题都有，且模拟题的题量合计 ≥40', () => {
    const real = manifest.files.filter((e) => e.kind === '真题');
    const sim = manifest.files.filter((e) => e.kind === '模拟题');
    expect(real.length).toBeGreaterThan(0);
    expect(sim.length).toBeGreaterThan(0);
    // 合并文件与分科文件有重叠，这里只按"至少有一份 40+"判断
    expect(Math.max(...sim.map((e) => e.count))).toBeGreaterThanOrEqual(40);
  });
});
