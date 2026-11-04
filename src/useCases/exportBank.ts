/** 导出：把库中的题目与来源还原成可再导入的题库 JSON。 */
import { QUESTION_BANK_SPEC, QUESTION_BANK_SPEC_VERSION, type QuestionBank } from '@/schemas';
import { db } from '@/db/db';

export interface ExportOptions {
  subjectId?: string;
  /** 只导出已审核的题（默认 false：导出全部，便于备份）。 */
  reviewedOnly?: boolean;
}

export async function exportBank(options: ExportOptions = {}): Promise<QuestionBank> {
  const all = options.subjectId
    ? await db.questions.where('subjectId').equals(options.subjectId).toArray()
    : await db.questions.toArray();

  const questions = all
    .filter((q) => (options.reviewedOnly ? q.reviewStatus === 'reviewed' : true))
    .sort((a, b) => a.id.localeCompare(b.id));

  const sourceIds = new Set(questions.flatMap((q) => q.sourceIds));
  const sourceRows = sourceIds.size > 0 ? await db.sources.bulkGet([...sourceIds]) : [];

  return {
    spec: QUESTION_BANK_SPEC,
    specVersion: QUESTION_BANK_SPEC_VERSION,
    meta: {
      title: options.subjectId ? `${options.subjectId} 题库导出` : 'LawMate 全量题库导出',
      exportedAt: new Date().toISOString(),
      generator: 'lawmate/0.1',
      note: `共 ${questions.length} 题`,
    },
    sources: sourceRows
      .filter((s): s is NonNullable<typeof s> => s !== undefined)
      .map(({ createdAt: _c, updatedAt: _u, ...rest }) => rest),
    questions: questions.map((q) => ({
      id: q.id,
      subjectId: q.subjectId,
      chapterId: q.chapterId,
      type: q.type,
      stem: q.stem,
      options: q.options,
      answerKeys: q.answerKeys,
      analysis: q.analysis,
      difficulty: q.difficulty,
      knowledgeIds: q.knowledgeIds,
      sourceIds: q.sourceIds,
      tags: q.tags,
      disputed: q.disputed,
      disputedNote: q.disputedNote,
      status: q.status,
      reviewStatus: q.reviewStatus,
      reviewedAt: q.reviewedAt,
      reviewedBy: q.reviewedBy,
      examProfile: q.examProfile,
      note: q.note,
    })),
  };
}

/** 浏览器下载 JSON 文件。 */
export function downloadJson(data: unknown, fileName: string): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}
