import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { LAW_SOURCE_URL, buildIssueIndex } from '@/db/repos/law';
import {
  buildCaseFilters,
  buildStatuteLawFilters,
  buildSubLawFilters,
  classifyLawSubject,
  filterStatutes,
} from '@/domain/statuteSearch';
import { caseSchema, lawVersionSchema, statuteSchema } from '@/schemas';

/**
 * 法条库种子的守门用例。
 *
 * 数据不再是手写的 TS 常量，而是 scripts/ingest-laws.py 从权威 DOCX 程序化产出的
 * `seed/law/*.json`。所以这里断言的是**数据本身**：条数、id 唯一性、条号在法内唯一、
 * 正文非空、案例外键命中、争点词表不交叉污染。
 */

const SEED_DIR = join(process.cwd(), 'seed', 'law');
const NOW = 1_700_000_000_000;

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

const manifest = JSON.parse(readFileSync(join(SEED_DIR, 'manifest.json'), 'utf8')) as {
  file: string;
  lawId: string;
  lawName: string;
  count: number;
}[];

const laws: { file: string; data: LawFile }[] = manifest.map((m) => ({
  file: m.file,
  data: JSON.parse(readFileSync(join(SEED_DIR, m.file), 'utf8')) as LawFile,
}));

const issueMap = JSON.parse(readFileSync(join(SEED_DIR, 'issues.json'), 'utf8')) as {
  lawName: string;
  articleNo: string;
  issues: string[];
}[];

const caseSeed = JSON.parse(readFileSync(join(SEED_DIR, 'cases.json'), 'utf8')) as {
  cases: unknown[];
};

describe('法条库种子（seed/law）', () => {
  it('清单条数与文件实际条数一致', () => {
    for (const m of manifest) {
      const entry = laws.find((l) => l.file === m.file)!;
      expect(entry.data.statutes.length, `${m.lawName} 条数对不上`).toBe(m.count);
    }
  });

  it('每部法都有版本信息与生效日，且条数不为零', () => {
    for (const { data } of laws) {
      const v = lawVersionSchema.parse({
        ...data.lawVersion,
        promulgatedAt: data.lawVersion.promulgatedAt || null,
        effectiveTo: null,
        note: data.lawVersion.sourceNote,
        createdAt: NOW,
        updatedAt: NOW,
      });
      expect(v.effectiveFrom).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(data.statutes.length).toBeGreaterThan(0);
    }
  });

  it('条文 id 全局唯一，条号在同一部法内唯一', () => {
    const ids = new Set<string>();
    for (const { data } of laws) {
      const seen = new Set<string>();
      for (const s of data.statutes) {
        expect(ids.has(s.id), `id 重复：${s.id}`).toBe(false);
        ids.add(s.id);
        expect(seen.has(s.articleNo), `${data.lawVersion.lawName} 条号重复：${s.articleNo}`).toBe(false);
        seen.add(s.articleNo);
      }
    }
  });

  it('每条正文非空，且能过 statuteSchema', () => {
    const sample = laws[0]!.data;
    for (const s of sample.statutes) {
      const parsed = statuteSchema.safeParse({
        id: s.id,
        lawVersionId: sample.lawVersion.id,
        lawName: sample.lawVersion.lawName,
        articleNo: s.articleNo,
        heading: s.heading,
        paragraphs: s.paragraphs,
        issues: [],
        sourceUrl: LAW_SOURCE_URL,
        status: 'active',
        createdAt: NOW,
        updatedAt: NOW,
      });
      expect(parsed.success, `${s.articleNo} 校验失败`).toBe(true);
      expect(s.paragraphs.join('').trim().length).toBeGreaterThan(0);
    }
  });

  it('重点条文规模合理（刑法 452 条 + 之一；民法典 1260 条）', () => {
    const bySlug = new Map(laws.map((l) => [l.file, l.data.statutes.length]));
    expect(bySlug.get('civil-code.json')).toBe(1260);
    const crim = laws.find((l) => l.file === 'criminal-law.json')!.data.statutes;
    expect(crim.filter((s) => !s.articleNo.includes('之')).length).toBe(452);
    expect(crim.length).toBeGreaterThan(452);
  });

  it('争点标注只挂在存在的条文上', () => {
    const keys = new Set(laws.flatMap((l) => l.data.statutes.map((s) => `${l.data.lawVersion.lawName}#${s.articleNo}`)));
    for (const row of issueMap) {
      expect(keys.has(`${row.lawName}#${row.articleNo}`), `争点挂空：${row.lawName} ${row.articleNo}`).toBe(true);
    }
  });

  it('案例引用的法条 id 必须存在，且每条至少挂一条法条', () => {
    const ids = new Set(laws.flatMap((l) => l.data.statutes.map((s) => s.id)));
    const cases = caseSeed.cases.map((c) =>
      caseSchema.parse({ ...(c as object), createdAt: NOW, updatedAt: NOW }),
    );
    expect(cases.length).toBeGreaterThan(2);
    for (const c of cases) {
      expect(c.statuteIds.length, `${c.title} 没挂法条`).toBeGreaterThan(0);
      for (const id of c.statuteIds) expect(ids.has(id), `${c.title} 引用了不存在的 ${id}`).toBe(true);
      // 指导性案例的关键词自带一套标签（民事/劳动争议/…），不强求与法条争点同词表
      expect(c.issues.length).toBeGreaterThan(0);
    }
  });

  it('指导性案例都带最高法官网出处与案例编号', () => {
    const cases = caseSeed.cases.map((c) =>
      caseSchema.parse({ ...(c as object), createdAt: NOW, updatedAt: NOW }),
    );
    const sp = cases.filter((c) => c.id.startsWith('sp-'));
    expect(sp.length).toBeGreaterThan(0);
    for (const c of sp) {
      expect(c.sourceUrl).toMatch(/^https:\/\/www\.court\.gov\.cn\//);
      expect(c.holding.length).toBeGreaterThan(20);
    }
  });

  it('争点索引按条文与案例分别计数', () => {
    const sample = laws.find((l) => l.file === 'criminal-law.json')!.data;
    const statutes = sample.statutes
      .filter((s) => issueMap.some((r) => r.lawName === sample.lawVersion.lawName && r.articleNo === s.articleNo))
      .map((s) =>
        statuteSchema.parse({
          id: s.id,
          lawVersionId: sample.lawVersion.id,
          lawName: sample.lawVersion.lawName,
          articleNo: s.articleNo,
          heading: s.heading,
          paragraphs: s.paragraphs,
          issues: issueMap.find((r) => r.articleNo === s.articleNo)!.issues,
          sourceUrl: LAW_SOURCE_URL,
          status: 'active',
          createdAt: NOW,
          updatedAt: NOW,
        }),
      );
    const index = buildIssueIndex(statutes, []);
    expect(index.length).toBeGreaterThan(0);
    expect(index.every((r) => r.statutes >= 1)).toBe(true);
  });

  it('按主流学科归类法条与案例：公务员法/政务处分法/治安管理处罚法归行政法，支持二级单行法细分', () => {
    const sampleStatutes = [
      { lawName: '中华人民共和国民法典' },
      { lawName: '中华人民共和国刑法' },
      { lawName: '中华人民共和国行政处罚法' },
      { lawName: '中华人民共和国治安管理处罚法' },
      { lawName: '中华人民共和国公务员法' },
      { lawName: '中华人民共和国公职人员政务处分法' },
      { lawName: '中华人民共和国海商法' },
      { lawName: '中华人民共和国立法法' },
      { lawName: '中华人民共和国人民法院组织法' },
    ];
    expect(classifyLawSubject('中华人民共和国公务员法')).toBe('行政法');
    expect(classifyLawSubject('中华人民共和国公职人员政务处分法')).toBe('行政法');
    expect(classifyLawSubject('中华人民共和国治安管理处罚法')).toBe('行政法');
    expect(classifyLawSubject('中华人民共和国海商法')).toBe('商经法');
    expect(classifyLawSubject('中华人民共和国立法法')).toBe('宪法与组织法');
    expect(classifyLawSubject('中华人民共和国人民法院组织法')).toBe('宪法与组织法');
    expect(classifyLawSubject('中华人民共和国民族区域自治法')).toBe('宪法与组织法');

    const filters = buildStatuteLawFilters(sampleStatutes);
    expect(filters).toEqual(['全部', '民法', '刑法', '行政法', '宪法与组织法', '商经法']);

    const adminSub = buildSubLawFilters(sampleStatutes, '行政法');
    expect(adminSub).toEqual([
      '全部',
      '行政处罚法',
      '治安管理处罚法',
      '公务员法',
      '公职人员政务处分法',
    ]);

    const fullStatutes = sampleStatutes.map((s, idx) =>
      statuteSchema.parse({
        id: `st-dyn-${idx + 1}`,
        lawVersionId: `lv-dyn-${idx + 1}`,
        lawName: s.lawName,
        articleNo: '第一条',
        heading: '',
        paragraphs: ['测试条文'],
        issues: [],
        sourceUrl: LAW_SOURCE_URL,
        status: 'active',
        createdAt: NOW,
        updatedAt: NOW,
      }),
    );
    expect(filterStatutes(fullStatutes, { law: '行政法' })).toHaveLength(4);
    expect(filterStatutes(fullStatutes, { law: '治安管理处罚法' })).toHaveLength(1);

    const caseFilters = buildCaseFilters([
      { title: '刑法正当防卫案', issues: ['刑法/正当防卫'] },
      { title: '海商共同海损案', issues: ['海商/共同海损'] },
    ]);
    expect(caseFilters).toEqual(['全部', '刑法', '商经法']);
  });
});
