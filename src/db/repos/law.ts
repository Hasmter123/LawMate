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

/** 法律之间的先后：按 LAW_VERSION_SEEDS 的声明顺序（刑法 → 民法典），而不是拼音。 */
const LAW_ORDER = new Map(LAW_VERSION_SEEDS.map((v, i) => [v.id, i]));
function lawOrder(s: Statute): number {
  return LAW_ORDER.get(s.lawVersionId) ?? Number.MAX_SAFE_INTEGER;
}

export async function listStatutes(): Promise<Statute[]> {
  const rows = await db.statutes.toArray();
  // 两部法都有「第十三条」这类条号：先按法律声明顺序分组，再按条号序号排
  return rows.sort((a, b) => lawOrder(a) - lawOrder(b) || articleOrder(a) - articleOrder(b));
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
  /** 本次新写入的条数。 */
  added: number;
  /** 写完后库里的总数。 */
  statutes: number;
  cases: number;
}

/** 内置种子规模，供界面判断是否需要「补齐」。 */
export function seedLibrarySize(): { statutes: number; cases: number } {
  return { statutes: STATUTE_SEEDS.length, cases: CASE_SEEDS.length };
}

/**
 * 把内置法条与案例**补齐**进本机库：按 id 比对，只写缺的那些，已有的不动。
 *
 * 早先的实现是"库里有内容就整体跳过"，结果种子扩容后老库永远停在旧条数；
 * 改成逐个 id 比对，扩容对老库也能生效，且重复点不会写第二份。
 */
export async function seedLawLibrary(): Promise<SeedLibraryResult> {
  const now = Date.now();
  const versions = LAW_VERSION_SEEDS.map((v) =>
    lawVersionSchema.parse({ ...v, createdAt: now, updatedAt: now }),
  );
  const statutes = STATUTE_SEEDS.map((s) =>
    statuteSchema.parse({ ...s, status: 'active', createdAt: now, updatedAt: now }),
  );
  const cases = CASE_SEEDS.map((c) => caseSchema.parse({ ...c, createdAt: now, updatedAt: now }));

  const [haveStatutes, haveCases, haveVersions] = await Promise.all([
    db.statutes.toCollection().primaryKeys(),
    db.cases.toCollection().primaryKeys(),
    db.lawVersions.toCollection().primaryKeys(),
  ]);
  const statSet = new Set(haveStatutes as string[]);
  const caseSet = new Set(haveCases as string[]);
  const verSet = new Set(haveVersions as string[]);

  const newStatutes = statutes.filter((s) => !statSet.has(s.id));
  const newCases = cases.filter((c) => !caseSet.has(c.id));
  const newVersions = versions.filter((v) => !verSet.has(v.id));

  await db.transaction('rw', db.lawVersions, db.statutes, db.cases, async () => {
    if (newVersions.length > 0) await db.lawVersions.bulkPut(newVersions);
    if (newStatutes.length > 0) await db.statutes.bulkPut(newStatutes);
    if (newCases.length > 0) await db.cases.bulkPut(newCases);
  });

  const [statutes_, cases_] = await Promise.all([db.statutes.count(), db.cases.count()]);
  return { added: newStatutes.length, statutes: statutes_, cases: cases_ };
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
