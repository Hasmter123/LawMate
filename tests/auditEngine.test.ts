import { describe, expect, it } from 'vitest';

import {
  auditQuestions,
  findingsToAuditQueueItems,
  type AuditContext,
  type AuditQuestionCandidate,
} from '@/domain/auditEngine';
import type { KnowledgeStandard } from '@/schemas';

const NOW = 1_760_000_000_000;

function makeStd(overrides: Partial<KnowledgeStandard> = {}): KnowledgeStandard {
  return {
    id: 'std_xf_01',
    packId: 'pack_test',
    packVersion: '1.0.0',
    subjectId: 'criminal-law',
    topic: '正当防卫',
    domain: 'exam',
    applicableYear: 2026,
    verificationStatus: 'draft',
    title: '特殊防卫条件',
    summary: '',
    canonicalRule: '对正在进行的严重危及人身安全的暴力犯罪采取防卫行为，不属于防卫过当。',
    statutoryBasis: '《刑法》第20条',
    statuteIds: ['st-criminal-law-020'],
    lawCitations: [],
    effectiveStatus: 'in_force',
    status: 'active',
    conflictTriggers: ['特殊防卫', '防卫过当'],
    deprecatedTerms: ['无限防卫权旧称'],
    forbiddenPhrases: ['普通盗窃均适用特殊防卫'],
    canonicalAnswers: [
      {
        normalizedStem: '关于特殊防卫的适用条件下列哪一说法是正确的',
        answerKeys: ['A'],
        note: '标准核定为 A',
      },
    ],
    alternativeViews: [
      {
        school: '实质解释说',
        conclusion: '行凶须达到严重危及人身安全的程度',
        credit: 'full',
        note: '',
      },
    ],
    flashcardSeed: null,
    tags: ['正当防卫'],
    sources: ['SYNTHETIC'],
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeQ(overrides: Partial<AuditQuestionCandidate> = {}): AuditQuestionCandidate {
  return {
    id: 'q_1',
    subjectId: 'criminal-law',
    type: 'single',
    stem: '关于特殊防卫的适用条件，下列哪一说法是正确的？',
    options: [
      { key: 'A', text: '针对正在进行的行凶等严重暴力犯罪可适用特殊防卫', explain: '' },
      { key: 'B', text: '针对普通盗窃行为亦可适用特殊防卫', explain: '' },
    ],
    answerKeys: ['A'],
    analysis: 'A项正确；B项错误，并非所有财产犯罪都适用特殊防卫，普通盗窃不适用。',
    rubric: null,
    sourceIds: ['src_exam_2024'],
    tags: ['正当防卫'],
    disputed: true,
    reviewStatus: 'reviewed',
    standardIds: ['std_xf_01'],
    contentHash: '',
    ...overrides,
  };
}

function makeCtx(overrides: Partial<AuditContext> = {}): AuditContext {
  return {
    standards: [makeStd()],
    lawVersions: [
      { id: 'lv-criminal-law', lawName: '中华人民共和国刑法', status: 'in_force', versionLabel: '2020' },
      { id: 'lv-old-security', lawName: '旧治安管理处罚条例', status: 'repealed', versionLabel: '1986' },
    ],
    sourcesById: new Map([
      ['src_exam_2024', { id: 'src_exam_2024', kind: 'exam_system', title: '2024年法考真题', edition: '', note: '' }],
      ['src_exam_noyear', { id: 'src_exam_noyear', kind: 'exam_system', title: '法考真题汇编', edition: '', note: '' }],
      ['src_ai', { id: 'src_ai', kind: 'ai_generated', title: 'AI 模拟题', edition: '', note: '' }],
    ]),
    ...overrides,
  };
}

describe('auditEngine.ts 8 类纯确定性安检规则', () => {
  it('干净且已核校的题目零告警，且解析中出现否定词批驳错误选项不误报 STANDARD_CONFLICT', () => {
    const report = auditQuestions([makeQ()], makeCtx());
    expect(report.findings).toHaveLength(0);
    expect(report.summary.flaggedQuestions).toBe(0);
  });

  it('规则 #1：通用句末截断、成对括号未闭合与解析残尾检测', () => {
    const qTruncStem = makeQ({
      id: 'q_trunc_1',
      stem: '甲在夜间遭遇乙持刀抢劫，情急之下夺刀反击并导致乙重伤，关于本案中甲的行为与',
    });
    const qUnclosed = makeQ({
      id: 'q_trunc_2',
      stem: '关于特殊防卫（刑法第二十条第三款，下列哪一选项正确？',
      analysis: 'A项正确，但需要注意本案中因为',
    });

    const report = auditQuestions([qTruncStem, qUnclosed], makeCtx());
    const f1 = report.findingsByQuestionId['q_trunc_1']?.find(
      (f) => f.ruleCode === 'TRUNCATED_OR_INCOMPLETE',
    );
    const f2 = report.findingsByQuestionId['q_trunc_2']?.find(
      (f) => f.ruleCode === 'TRUNCATED_OR_INCOMPLETE',
    );
    expect(f1?.severity).toBe('error');
    expect(f2?.evidence).toContain('成对符号未闭合');
    expect(f2?.evidence).toContain('解析句末疑似截断');
  });

  it('规则 #2：精确哈希去重 + 同科目分桶 2-shingle Jaccard 近似查重（跨科目不误报）', () => {
    const qBase = makeQ({
      id: 'q_dup_base',
      stem: '甲在深夜回家途中遭遇乙持匕首抢劫财物，甲奋力反抗将乙打成重伤，关于甲的行为定性下列哪一说法正确？',
    });
    const qNear = makeQ({
      id: 'q_dup_near',
      stem: '甲在深夜回家途中遭遇乙持匕首抢劫财物，甲奋力反抗将乙打成重伤。关于甲的行为定性下列哪一说法正确？',
      answerKeys: ['B'],
    });
    const qDiffSubject = makeQ({
      id: 'q_dup_other_subj',
      subjectId: 'civil-law',
      stem: '甲在深夜回家途中遭遇乙持匕首抢劫财物，甲奋力反抗将乙打成重伤，关于甲的行为定性下列哪一说法正确？',
      answerKeys: ['B'],
      standardIds: [],
    });

    const report = auditQuestions([qBase, qNear, qDiffSubject], makeCtx());
    expect(
      report.findingsByQuestionId['q_dup_near']?.some((f) => f.ruleCode === 'DUPLICATE_CONTENT'),
    ).toBe(true);
    expect(
      report.findingsByQuestionId['q_dup_other_subj']?.some((f) => f.ruleCode === 'DUPLICATE_CONTENT'),
    ).toBeFalsy();
  });

  it('规则 #3：合并 scanLegacyLaws 与动态非现行 lawVersions 告警', () => {
    const qOldCivil = makeQ({
      id: 'q_old_1',
      analysis: '根据《合同法》第52条以及旧治安管理处罚条例的规定。',
    });
    const report = auditQuestions([qOldCivil], makeCtx());
    const hit = report.findingsByQuestionId['q_old_1']?.find(
      (f) => f.ruleCode === 'STALE_LAW_VERSION',
    );
    expect(hit).toBeDefined();
    expect(hit?.evidence).toContain('合同法');
    expect(hit?.evidence).toContain('旧治安管理处罚条例');
  });

  it('规则 #4：显式 deprecatedTerms / forbiddenPhrases 与 canonicalAnswers 硬比对', () => {
    const qBadPhrase = makeQ({
      id: 'q_conflict_1',
      analysis: '本题属于无限防卫权旧称，且普通盗窃均适用特殊防卫。',
      answerKeys: ['B'],
    });
    const report = auditQuestions([qBadPhrase], makeCtx());
    const hit = report.findingsByQuestionId['q_conflict_1']?.find(
      (f) => f.ruleCode === 'STANDARD_CONFLICT',
    );
    expect(hit).toBeDefined();
    expect(hit?.evidence).toContain('无限防卫权旧称');
    expect(hit?.evidence).toContain('普通盗窃均适用特殊防卫');
    expect(hit?.evidence).toContain('核定答案冲突');
  });

  it('规则 #5/#6/#7/#8：已知争议未标、缺年份/缺来源、AI 未复核隔离、同科未匹配标准', () => {
    const qDisputeMissing = makeQ({
      id: 'q_r5',
      disputed: false,
      sourceIds: ['src_exam_noyear'],
    });
    const qAiUnmatched = makeQ({
      id: 'q_r78',
      stem: '关于刑法中的累犯构成条件，下列哪一选项符合现行法律规定？',
      options: [
        { key: 'A', text: '前后罪均为故意犯罪且均被判处有期徒刑以上刑罚', explain: '' },
        { key: 'B', text: '过失犯罪也可以构成一般累犯', explain: '' },
      ],
      analysis: '一般累犯要求前后罪均为故意犯罪。',
      sourceIds: ['src_ai'],
      reviewStatus: 'draft',
      standardIds: [],
      tags: ['累犯'],
    });

    const report = auditQuestions([qDisputeMissing, qAiUnmatched], makeCtx());

    expect(
      report.findingsByQuestionId['q_r5']?.map((f) => f.ruleCode),
    ).toEqual(expect.arrayContaining(['KNOWN_CONTROVERSY', 'MISSING_SOURCE_OR_YEAR']));

    expect(
      report.findingsByQuestionId['q_r78']?.map((f) => f.ruleCode),
    ).toEqual(expect.arrayContaining(['AI_ORIGIN_ISOLATION', 'UNMATCHED_STANDARD']));

    // 转换为可落库 AuditQueueItem 且主键格式确定
    const rows = findingsToAuditQueueItems(report.findings, { bankId: 'bk_1', now: NOW });
    expect(rows.every((r) => r.id === `${r.questionId}::${r.ruleCode}`)).toBe(true);
  });
});
