import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { db } from '@/db/db';
import { setDisputed } from '@/db/repos/questions';
import { resolveDisputeMeta } from '@/domain/dispute';
import { LEGACY_LAW_KEYWORDS, scanLegacyLaws } from '@/domain/legacyLaw';
import { importBank, preflight } from '@/importers/questionBank';
import { questionImportSchema, questionSchema } from '@/schemas';
import { exportBank } from '@/useCases/exportBank';

const SOURCE = {
  id: 'src_test_01',
  kind: 'textbook' as const,
  title: '民法学教材',
  locator: 'P1',
};

function makeRawQuestion(over: Record<string, unknown> = {}) {
  return {
    subjectId: 'civil-law',
    type: 'single',
    stem: '关于民事法律行为效力的说法，下列哪一选项是正确的？',
    options: [
      { key: 'A', text: '选项 A' },
      { key: 'B', text: '选项 B' },
    ],
    answerKeys: ['A'],
    sourceIds: ['src_test_01'],
    ...over,
  };
}

function makeBank(questions: unknown[]) {
  return {
    spec: 'lawmate.questionbank',
    specVersion: 1,
    meta: { title: '测试题库' },
    sources: [SOURCE],
    questions,
  };
}

const emptyIndex = { ids: new Map<string, string>(), hashes: new Set<string>() };

describe('scanLegacyLaws（纯函数旧法关键词扫描）', () => {
  it('覆盖全部已废止旧法关键词，在题干或解析命中时确定性返回', () => {
    for (const kw of LEGACY_LAW_KEYWORDS) {
      expect(scanLegacyLaws(`根据《${kw}》的规定，下列说法正确的是：`)).toEqual([kw]);
      expect(scanLegacyLaws('普通题干', `解析依据${kw}第10条。`)).toEqual([kw]);
    }
  });

  it('同时命中多个旧法时去重并按固定顺序返回', () => {
    const hits = scanLegacyLaws(
      '依据《物权法》与《合同法》的规定',
      '原《合同法》和《担保法》已由《民法典》替代。',
    );
    expect(hits).toEqual(['合同法', '物权法', '担保法']);
  });

  it('排除现行《劳动合同法》，不误报为旧《合同法》', () => {
    expect(scanLegacyLaws('依据《劳动合同法》的规定，用人单位应当支付经济补偿。')).toEqual([]);
    expect(
      scanLegacyLaws('《劳动合同法》与原《合同法》存在衔接问题。'),
    ).toEqual(['合同法']);
  });
});

describe('preflight 旧法时效风险提示（非阻断）', () => {
  it('命中旧法时输出提示题数与对应题号，但仍判为 create 且 ok=true', () => {
    const r = preflight(
      makeBank([
        makeRawQuestion({ id: 'q_mf_clean', stem: '根据《民法典》规定，下列表述正确的是：' }),
        makeRawQuestion({
          id: 'q_mf_old_1',
          stem: '根据《合同法》第52条，合同无效的情形包括：',
        }),
        makeRawQuestion({
          id: 'q_mf_old_2',
          stem: '甲乙之间的抵押纠纷，下列表述正确的是：',
          analysis: '本题考查原《物权法》与《担保法》的衔接。',
        }),
      ]),
      emptyIndex,
      { now: 1000 },
    );

    expect(r.ok).toBe(true);
    expect(r.tally.create).toBe(3);
    expect(r.tally.invalid).toBe(0);
    expect(r.tally.legacyLaw).toBe(2);
    expect(r.legacyLawWarnings).toEqual([
      { index: 1, id: 'q_mf_old_1', keywords: ['合同法'] },
      { index: 2, id: 'q_mf_old_2', keywords: ['物权法', '担保法'] },
    ]);
    expect(r.items[0]?.legacyLaws).toEqual([]);
    expect(r.items[1]?.legacyLaws).toEqual(['合同法']);
    expect(r.items[2]?.legacyLaws).toEqual(['物权法', '担保法']);
  });
});

describe('disputeType 细分与 schema v2/旧数据向下兼容', () => {
  it('未传 disputeType 的旧版数据可正常解析，默认 disputeType=null', () => {
    const parsedImport = questionImportSchema.parse(makeRawQuestion({ disputed: true }));
    expect(parsedImport.disputed).toBe(true);
    expect(parsedImport.disputeType).toBeNull();

    const parsedRow = questionSchema.parse({
      ...makeRawQuestion({ disputed: true }),
      id: 'q_mf_legacy',
      createdAt: 1000,
      updatedAt: 1000,
    });
    expect(parsedRow.disputed).toBe(true);
    expect(parsedRow.disputeType).toBeNull();
  });

  it('resolveDisputeMeta 区分旧法待核（warn）、学说争议（bad）与旧版无分类数据', () => {
    expect(resolveDisputeMeta({ disputed: false, disputeType: null, disputedNote: '' })).toBeNull();

    const legacy = resolveDisputeMeta({
      disputed: true,
      disputeType: 'legacy_law',
      disputedNote: '',
    });
    expect(legacy?.tone).toBe('warn');
    expect(legacy?.badgeLabel).toBe('旧法待核');

    const doctrine = resolveDisputeMeta({
      disputed: true,
      disputeType: 'doctrine_conflict',
      disputedNote: '',
    });
    expect(doctrine?.tone).toBe('bad');
    expect(doctrine?.badgeLabel).toBe('学说争议');

    const typo = resolveDisputeMeta({
      disputed: true,
      disputeType: 'typo',
      disputedNote: '',
    });
    expect(typo?.tone).toBe('bad');
    expect(typo?.badgeLabel).toBe('题干/答案存疑');

    const compat = resolveDisputeMeta({
      disputed: true,
      disputeType: null,
      disputedNote: '旧版仅布尔标记',
    });
    expect(compat?.tone).toBe('bad');
    expect(compat?.badgeLabel).toBe('有争议');
    expect(compat?.title).toBe('旧版仅布尔标记');
  });
});

describe('setDisputed 与导入导出往返保留 disputeType', () => {
  beforeEach(async () => {
    await db.open();
    await Promise.all([db.questions.clear(), db.sources.clear(), db.importBatches.clear()]);
  });

  afterEach(async () => {
    await Promise.all([db.questions.clear(), db.sources.clear(), db.importBatches.clear()]);
  });

  it('标记旧法过时、取消标记、再导出均正确持久化', async () => {
    await importBank(makeBank([makeRawQuestion({ id: 'q_mf_roundtrip' })]));

    await setDisputed('q_mf_roundtrip', true, '依据民法典已修改', 'legacy_law');
    let row = await db.questions.get('q_mf_roundtrip');
    expect(row?.disputed).toBe(true);
    expect(row?.disputeType).toBe('legacy_law');

    const exported = await exportBank();
    expect(exported.questions[0]?.disputeType).toBe('legacy_law');

    await setDisputed('q_mf_roundtrip', false, '', null);
    row = await db.questions.get('q_mf_roundtrip');
    expect(row?.disputed).toBe(false);
    expect(row?.disputeType).toBeNull();
  });
});
