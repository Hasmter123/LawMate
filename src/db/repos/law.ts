/**
 * 法条与案例的读写。
 *
 * 种子入库是幂等的：表里已有数据就直接返回 skipped，不会追加第二份。
 * 法条一律先过 zod 校验再写——原文抄错一个字比功能坏掉更难发现。
 */
import { db } from '@/db/db';
import { CASE_SEEDS, LAW_VERSION_SEEDS, STATUTE_SEEDS } from '@/domain/lawSeed';
import { caseSchema, lawVersionSchema, statuteSchema } from '@/schemas';
import type { CaseEntry, Statute } from '@/schemas';

/** 条号排序键：id 末尾的序号（st-crim-020 → 20）。中文条号不能直接比大小（二十 < 三）。 */
function articleOrder(s: Statute): number {
  const m = s.id.match(/(\d+)$/);
  return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER;
}

export async function listStatutes(): Promise<Statute[]> {
  const rows = await db.statutes.toArray();
  return rows.sort((a, b) => articleOrder(a) - articleOrder(b));
}

export async function listCases(): Promise<CaseEntry[]> {
  const rows = await db.cases.toArray();
  return rows.sort((a, b) => b.year - a.year);
}

export async function countLibrary(): Promise<{ statutes: number; cases: number }> {
  const [statutes, cases] = await Promise.all([db.statutes.count(), db.cases.count()]);
  return { statutes, cases };
}

export interface SeedLibraryResult {
  statutes: number;
  cases: number;
  /** 库里已有内容时跳过，返回 true。 */
  skipped: boolean;
}

/** 把内置法条与案例写进本机库。已有数据则整体跳过，避免重复。 */
export async function seedLawLibrary(): Promise<SeedLibraryResult> {
  const existing = await db.statutes.count();
  if (existing > 0) {
    const cases = await db.cases.count();
    return { statutes: existing, cases, skipped: true };
  }

  const now = Date.now();
  const versions = LAW_VERSION_SEEDS.map((v) =>
    lawVersionSchema.parse({ ...v, createdAt: now, updatedAt: now }),
  );
  const statutes = STATUTE_SEEDS.map((s) =>
    statuteSchema.parse({ ...s, status: 'active', createdAt: now, updatedAt: now }),
  );
  const cases = CASE_SEEDS.map((c) =>
    caseSchema.parse({ ...c, createdAt: now, updatedAt: now }),
  );

  await db.transaction('rw', db.lawVersions, db.statutes, db.cases, async () => {
    await db.lawVersions.bulkPut(versions);
    await db.statutes.bulkPut(statutes);
    await db.cases.bulkPut(cases);
  });

  return { statutes: statutes.length, cases: cases.length, skipped: false };
}

/** 右侧争点索引：把条文与案例按争点汇总，计数只用真实入库数据。 */
export interface IssueRow {
  issue: string;
  statutes: number;
  cases: number;
}

export function buildIssueIndex(statutes: Statute[], cases: CaseEntry[]): IssueRow[] {
  const map = new Map<string, IssueRow>();
  const bump = (key: 'statutes' | 'cases', issue: string) => {
    const row = map.get(issue) ?? { issue, statutes: 0, cases: 0 };
    row[key] += 1;
    map.set(issue, row);
  };
  for (const s of statutes) for (const i of s.issues) bump('statutes', i);
  for (const c of cases) for (const i of c.issues) bump('cases', i);
  return [...map.values()].sort(
    (a, b) => b.statutes + b.cases - (a.statutes + a.cases) || a.issue.localeCompare(b.issue),
  );
}
