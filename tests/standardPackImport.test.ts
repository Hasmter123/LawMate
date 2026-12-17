import 'fake-indexeddb/auto';

import { afterEach, describe, expect, it } from 'vitest';

import { deleteDb, LawMateDB, openDb } from '@/db/db';
import { listKnowledgeStandards } from '@/db/repos/standards';
import { importStandardPack, preflightStandardPack } from '@/importers/standardPack';
import { standardCardId, standardClozeCardId } from '@/schemas';
import syntheticPack from './fixtures/synthetic-standard-pack.json';

const opened: LawMateDB[] = [];

afterEach(async () => {
  while (opened.length > 0) {
    await deleteDb(opened.pop()!);
  }
});

describe('standardPack.ts 解析、预检与幂等入库', () => {
  it('能正确预检 synthetic test-only 标准包、报告缺失法条 ID 且幂等入库', async () => {
    const existingStatutes = new Set(['st-criminal-law-020']);
    const report = preflightStandardPack(syntheticPack, {
      existingStatuteIds: existingStatutes,
      now: 1_760_000_000_000,
    });

    expect(report.ok).toBe(true);
    expect(report.meta?.synthetic).toBe(true);
    expect(report.stats).toEqual({
      total: 2,
      valid: 2,
      invalid: 0,
      withDisputes: 1,
      withFlashcardSeed: 2,
      withClozeSeed: 1,
    });
    expect(report.missingStatuteIds).toEqual(['st-nonexistent-999']);

    const inst = new LawMateDB(`test-std-pack-${Date.now()}`);
    opened.push(inst);
    await openDb(inst);

    const first = await importStandardPack(report, inst);
    expect(first).toEqual({
      packId: 'pack_synthetic_test_only_v1',
      created: 2,
      updated: 0,
    });

    const second = await importStandardPack(report, inst);
    expect(second).toEqual({
      packId: 'pack_synthetic_test_only_v1',
      created: 0,
      updated: 2,
    });

    const rows = await listKnowledgeStandards({ subjectId: 'criminal-law' }, inst);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.domain).toBe('exam');
    expect(rows[1]?.domain).toBe('academic');
  });

  it('拒绝非法 spec 或重复 standard id，并确保原子卡与 Cloze 卡派生 ID 互不冲突', () => {
    const badSpec = preflightStandardPack({ spec: 'wrong', specVersion: 1 });
    expect(badSpec.ok).toBe(false);

    const dupPack = {
      ...syntheticPack,
      standards: [syntheticPack.standards[0], syntheticPack.standards[0]],
    };
    const dupReport = preflightStandardPack(dupPack);
    expect(dupReport.ok).toBe(false);
    expect(dupReport.issues.some((i) => i.message.includes('标准卡 id 重复'))).toBe(true);

    expect(standardCardId('std_test_zdfw_01')).toBe('cd_std_std_test_zdfw_01');
    expect(standardClozeCardId('std_test_zdfw_01')).toBe('cd_std_cloze_std_test_zdfw_01');
    expect(standardCardId('std_test_zdfw_01')).not.toBe(standardClozeCardId('std_test_zdfw_01'));
  });
});
