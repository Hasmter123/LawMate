import { describe, expect, it } from 'vitest';

import { isAiSimulated } from '@/domain/questionOrigin';
import type { SourceKind } from '@/schemas';

/**
 * PRD 阶段 3 的口径：「有来源的题可练，但 AI 生成的模拟题必须在界面显式标注」。
 * 判定不落在 questions 上，而是从来源的 kind 推导——这几条用例把这个推导钉死，
 * 免得以后有人给 questions 加个 origin 字段造出第二处真相。
 */

function src(kind: SourceKind) {
  return { kind };
}

describe('isAiSimulated', () => {
  it('真题来源（exam_system）不算模拟题', () => {
    expect(isAiSimulated([src('exam_system')])).toBe(false);
  });

  it('ai_generated 来源算模拟题', () => {
    expect(isAiSimulated([src('ai_generated')])).toBe(true);
  });

  it('一题多来源时取「或」：只要有一个 AI 来源就整体按模拟题对待', () => {
    expect(isAiSimulated([src('exam_system'), src('ai_generated')])).toBe(true);
  });

  it('教材 / 法条 / 课堂 PPT 都不算模拟题', () => {
    for (const kind of ['textbook', 'statute', 'judicial_interpretation', 'teacher_ppt', 'personal_note'] as const) {
      expect(isAiSimulated([src(kind)])).toBe(false);
    }
  });

  it('没有来源时不算模拟题（无来源由 QuestionMeta 的「无来源」标单独处理）', () => {
    expect(isAiSimulated([])).toBe(false);
  });
});
