/**
 * 法条库与案例库的读写。
 *
 * 数据来源不是打包进 JS 的常量，而是 `seed/law/*.json`（构建时拷进 dist/seed）：
 * 全量 10 部法 2900+ 条放进 bundle 会把首屏体积抬高一个数量级，按需 fetch 更合适。
 *
 * 每部法的 JSON 结构：{ lawVersion: {...}, statutes: [{id, articleNo, heading, paragraphs}] }
 * 争点（issues）不在全量 JSON 里——它是人工标注，单独放在 issues.json，按「法名 + 条号」挂上去。
 */
import { db } from '@/db/db';
import { caseSchema, lawVersionSchema, statuteSchema } from '@/schemas';
import type { CaseEntry, Statute } from '@/schemas';

const BASE = '/seed/law';
/** 国家法律法规数据库（原件为批量下载的 Word）。单条没有独立 URL，出处记在版本注记里。 */
export const LAW_SOURCE_URL = 'https://flk.npc.gov.cn/';

export interface LawManifestEntry {
  file: string;
  lawId: string;
  lawName: string;
  count: number;
}

interface LawFile {
  lawVersion: {
    id: string;
    lawName: string;
    versionLabel: string;
    promulgatedAt: string;
    effectiveFrom: string;
    status: 'in_force' | 'amended' | 'repealed' | 'pending';
    sourceNote: string;
  };
  statutes: { id: string; articleNo: string; heading: string; paragraphs: string[] }[];
}

interface IssueMap {
  lawName: string;
  articleNo: string;
  issues: string[];
}

export async function fetchManifest(): Promise<LawManifestEntry[]> {
  const res = await fetch(`${BASE}/manifest.json`);
  if (!res.ok) throw new Error(`读取法条清单失败：HTTP ${res.status}`);
  return (await res.json()) as LawManifestEntry[];
}

export interface LibraryStats {
  laws: number;
  statutes: number;
  cases: number;
}

/** 清单里的总条数（界面在未载入时也要能显示「内置 N 条 / M 个案例」）。 */
export async function fetchLibraryStats(): Promise<LibraryStats> {
  const manifest = await fetchManifest();
  const statutes = manifest.reduce((n, m) => n + m.count, 0);
  let cases = 0;
  try {
    const res = await fetch(`${BASE}/cases.json`);
    if (res.ok) cases = ((await res.json()) as { cases: unknown[] }).cases.length;
  } catch {
    cases = 0;
  }
  return { laws: manifest.length, statutes, cases };
}

export interface LoadResult {
  statutes: number;
  cases: number;
  /** 本次新写入条数。 */
  added: number;
}

let loadInFlight: Promise<LoadResult> | null = null;

/**
 * 把内置法条库与案例补齐进本机库。按 id 比对，只写缺的，重复调用不产生第二份。
 * 并发调用共享同一个 Promise，避免连点把 2900 条写两遍。
 */
export async function loadLawLibrary(onProgress?: (done: number, total: number) => void): Promise<LoadResult> {
  if (loadInFlight) return loadInFlight;
  loadInFlight = (async () => {
    const manifest = await fetchManifest();
    const selected = manifest.filter((m) => m.file !== 'cases.json');
    const total = selected.length;

    const issueRes = await fetch(`${BASE}/issues.json`);
    const issueList: IssueMap[] = issueRes.ok ? ((await issueRes.json()) as IssueMap[]) : [];
    const issueKey = new Map<string, string[]>(
      issueList.map((i) => [`${i.lawName}#${i.articleNo}`, i.issues]),
    );

    const now = Date.now();
    const versions = [];
    const statutes = [];
    for (let i = 0; i < selected.length; i += 1) {
      const entry = selected[i]!;
      const res = await fetch(`${BASE}/${entry.file}`);
      if (!res.ok) throw new Error(`读取 ${entry.file} 失败：HTTP ${res.status}`);
      const data = (await res.json()) as LawFile;

      versions.push(
        lawVersionSchema.parse({
          id: data.lawVersion.id,
          lawName: data.lawVersion.lawName,
          versionLabel: data.lawVersion.versionLabel,
          promulgatedAt: data.lawVersion.promulgatedAt || null,
          effectiveFrom: data.lawVersion.effectiveFrom,
          effectiveTo: null,
          status: data.lawVersion.status,
          note: data.lawVersion.sourceNote,
          createdAt: now,
          updatedAt: now,
        }),
      );

      for (const s of data.statutes) {
        statutes.push(
          statuteSchema.parse({
            id: s.id,
            lawVersionId: data.lawVersion.id,
            lawName: data.lawVersion.lawName,
            articleNo: s.articleNo,
            heading: s.heading ?? '',
            paragraphs: s.paragraphs,
            issues: issueKey.get(`${data.lawVersion.lawName}#${s.articleNo}`) ?? [],
            sourceUrl: LAW_SOURCE_URL,
            status: 'active',
            createdAt: now,
            updatedAt: now,
          }),
        );
      }
      onProgress?.(i + 1, total);
    }

    const caseRes = await fetch(`${BASE}/cases.json`);
    const cases: CaseEntry[] = caseRes.ok
      ? ((await caseRes.json()) as { cases: unknown[] }).cases.map((c) =>
          caseSchema.parse({ ...(c as object), createdAt: now, updatedAt: now }),
        )
      : [];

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

    return { statutes: statutes.length, cases: cases.length, added: newStatutes.length };
  })();

  try {
    return await loadInFlight;
  } finally {
    loadInFlight = null;
  }
}

/**
 * 条号排序键（st-criminal-law-020 → 20，st-criminal-law-017-1 → 17.01）。
 * 不能取「末尾所有数字」：那样 `之一` 的 -017-1 会被当成第 1 条，排在正文最前面。
 */
function articleOrder(s: Statute): number {
  const m = s.id.match(/-(\d{3})(?:-(\d+))?$/);
  if (!m) return Number.MAX_SAFE_INTEGER;
  const base = Number(m[1]);
  const variant = m[2] ? Number(m[2]) / 100 : 0;
  return base + variant;
}

function lawRank(s: Statute): number {
  // 单行本顺序：核心部门法在前，单行法紧随其后；未登记的排后面
  const order = [
    '刑法',
    '民法典',
    '刑事诉讼法',
    '民事诉讼法',
    '行政',
    '治安管理处罚法',
    '公务员',
    '政务处分法',
    '立法法',
    '人民法院组织法',
    '民族区域自治法',
    '海商法',
  ];
  const idx = order.findIndex((k) => s.lawName.includes(k));
  return idx === -1 ? order.length : idx;
}

export async function listStatutes(): Promise<Statute[]> {
  const rows = await db.statutes.toArray();
  return rows.sort(
    (a, b) =>
      lawRank(a) - lawRank(b) ||
      a.lawName.localeCompare(b.lawName, 'zh-Hans-CN') ||
      articleOrder(a) - articleOrder(b),
  );
}

export async function listCases(): Promise<CaseEntry[]> {
  const rows = await db.cases.toArray();
  return rows.sort((a, b) => b.year - a.year);
}

export async function countLibrary(): Promise<{ statutes: number; cases: number }> {
  const [statutes, cases] = await Promise.all([db.statutes.count(), db.cases.count()]);
  return { statutes, cases };
}

/** 右侧争点索引：只统计有人工标注的条目，计数用真实入库数据。 */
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
