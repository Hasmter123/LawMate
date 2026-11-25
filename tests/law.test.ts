import { describe, expect, it } from 'vitest';

import { buildIssueIndex, seedLibrarySize } from '@/db/repos/law';
import { CASE_SEEDS, LAW_VERSION_SEEDS, STATUTE_SEEDS } from '@/domain/lawSeed';
import { caseSchema, lawVersionSchema, statuteSchema } from '@/schemas';

/**
 * 内置法条种子的守门用例。
 *
 * 这批数据是手抄的真实条文，最容易出的错不是代码，是抄错字、漏出处、
 * 案例挂到一个不存在的条号上——所以断言盯的是数据本身。
 */

const NOW = 1_700_000_000_000;
const statutes = STATUTE_SEEDS.map((s) =>
  statuteSchema.parse({ ...s, status: 'active', createdAt: NOW, updatedAt: NOW }),
);
const cases = CASE_SEEDS.map((c) => caseSchema.parse({ ...c, createdAt: NOW, updatedAt: NOW }));

describe('内置法条种子', () => {
  it('每条法条都能过 schema', () => {
    for (const s of STATUTE_SEEDS) {
      const parsed = statuteSchema.safeParse({ ...s, status: 'active', createdAt: NOW, updatedAt: NOW });
      expect(parsed.success, `${s.articleNo} 校验失败：${parsed.success ? '' : parsed.error.message}`).toBe(true);
    }
    expect(statutes.length).toBeGreaterThanOrEqual(10);
  });

  it('每条法条都有可打开的出处，且绑定了法律版本', () => {
    for (const s of statutes) {
      expect(s.sourceUrl).toMatch(/^https:\/\//);
      expect(s.lawVersionId.length).toBeGreaterThan(0);
    }
    const versionIds = new Set(LAW_VERSION_SEEDS.map((v) => lawVersionSchema.parse({ ...v, createdAt: NOW, updatedAt: NOW }).id));
    for (const s of statutes) expect(versionIds.has(s.lawVersionId)).toBe(true);
  });

  it('id 全局唯一，条号在同一部法内唯一', () => {
    expect(new Set(STATUTE_SEEDS.map((s) => s.id)).size).toBe(STATUTE_SEEDS.length);
    const keys = STATUTE_SEEDS.map((s) => `${s.lawName}#${s.articleNo}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('案例引用的法条必须存在', () => {
    const ids = new Set(STATUTE_SEEDS.map((s) => s.id));
    for (const c of cases) {
      expect(c.statuteIds.length).toBeGreaterThan(0);
      for (const id of c.statuteIds) expect(ids.has(id), `${c.title} 引用了不存在的 ${id}`).toBe(true);
    }
  });

  it('案例的争点必须落在法条争点词表内', () => {
    const vocab = new Set(STATUTE_SEEDS.flatMap((s) => s.issues));
    for (const c of cases) {
      for (const issue of c.issues) expect(vocab.has(issue), `${c.title} 的争点「${issue}」不在词表里`).toBe(true);
    }
  });

  it('seedLibrarySize 与实际种子长度一致（界面上的「补齐」判断靠它）', () => {
    expect(seedLibrarySize()).toEqual({
      statutes: STATUTE_SEEDS.length,
      cases: CASE_SEEDS.length,
    });
  });

  it('争点索引按条文与案例分别计数', () => {
    const index = buildIssueIndex(statutes, cases);
    const byName = new Map(index.map((r) => [r.issue, r]));
    expect(byName.get('正当防卫的成立条件')).toMatchObject({ statutes: 1, cases: 1 });
    expect(byName.get('特殊防卫的适用范围')).toMatchObject({ statutes: 1, cases: 1 });
    // 排序：合计多的在前
    const totals = index.map((r) => r.statutes + r.cases);
    expect([...totals].sort((a, b) => b - a)).toEqual(totals);
  });
});
