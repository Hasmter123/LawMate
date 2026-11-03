import { describe, expect, it } from 'vitest';

import { grade, summarize, type GradableQuestion } from '@/domain/scoring';

const OPTS = ['A', 'B', 'C', 'D'].map((key) => ({ key }));

function q(
  type: GradableQuestion['type'],
  answerKeys: string[],
  options = OPTS,
): GradableQuestion {
  return { type, options, answerKeys };
}

describe('判分：单选题 / 判断题', () => {
  it('选对即正确', () => {
    const r = grade(q('single', ['A']), ['A'], 'all-or-nothing');
    expect(r.verdict).toBe('correct');
    expect(r.scoreAwarded).toBe(1);
    expect(r.isCorrect).toBe(true);
  });

  it('选错即错误，即便只差一个选项', () => {
    const r = grade(q('single', ['A']), ['B'], 'all-or-nothing');
    expect(r.verdict).toBe('wrong');
    expect(r.scoreAwarded).toBe(0);
  });

  it('判断题只认选项编号，不依赖"正确/错误"字样', () => {
    const tf = q('tf', ['B'], [
      { key: 'A' },
      { key: 'B' },
    ]);
    expect(grade(tf, ['B'], 'all-or-nothing').verdict).toBe('correct');
    expect(grade(tf, ['A'], 'all-or-nothing').verdict).toBe('wrong');
  });
});

describe('判分：边界情况', () => {
  it('未作答返回 unanswered，而不是错误', () => {
    const r = grade(q('single', ['A']), [], 'all-or-nothing');
    expect(r.verdict).toBe('unanswered');
    expect(r.isCorrect).toBe(false);
  });

  it('空白字符串视为未作答', () => {
    expect(grade(q('single', ['A']), ['  ', ''], 'all-or-nothing').verdict).toBe('unanswered');
  });

  it('选择了不存在的选项判为数据错误 invalid，不记为用户答错', () => {
    const r = grade(q('single', ['A']), ['F'], 'all-or-nothing');
    expect(r.verdict).toBe('invalid');
    expect(r.dataError).toContain('不存在的选项');
  });

  it('题目答案为空判为 invalid', () => {
    expect(grade(q('single', []), ['A'], 'all-or-nothing').verdict).toBe('invalid');
  });

  it('答案不在选项中判为 invalid', () => {
    expect(grade(q('single', ['E']), ['A'], 'all-or-nothing').verdict).toBe('invalid');
  });

  it('答案编号重复判为 invalid', () => {
    const r = grade(q('multi', ['A', 'A']), ['A'], 'all-or-nothing');
    expect(r.verdict).toBe('invalid');
    expect(r.dataError).toContain('重复');
  });

  it('选项编号重复判为 invalid', () => {
    const bad = q('single', ['A'], [
      { key: 'A' },
      { key: 'A' },
    ]);
    expect(grade(bad, ['A'], 'all-or-nothing').verdict).toBe('invalid');
  });

  it('单选给了两个答案判为 invalid（题目数据坏了，不是用户错）', () => {
    expect(grade(q('single', ['A', 'B']), ['A'], 'all-or-nothing').verdict).toBe('invalid');
  });

  it('重复选择同一项会去重，不影响判定', () => {
    const r = grade(q('multi', ['A', 'B']), ['B', 'A', 'A'], 'all-or-nothing');
    expect(r.verdict).toBe('correct');
  });

  it('乱序选择不影响判定', () => {
    const r = grade(q('multi', ['A', 'C']), ['C', 'A'], 'all-or-nothing');
    expect(r.verdict).toBe('correct');
  });
});

describe('判分：多选三档口径', () => {
  const multi = q('multi', ['A', 'B', 'C']);

  it('法考口径：少选不得分', () => {
    const r = grade(multi, ['A', 'B'], 'all-or-nothing');
    expect(r.verdict).toBe('wrong');
    expect(r.scoreAwarded).toBe(0);
    expect(r.reason).toContain('少选');
  });

  it('法考口径：多选（含错项）不得分', () => {
    const r = grade(multi, ['A', 'B', 'C', 'D'], 'all-or-nothing');
    expect(r.verdict).toBe('wrong');
    expect(r.reason).toContain('错项');
  });

  it('法考口径：全对才得分', () => {
    expect(grade(multi, ['A', 'B', 'C'], 'all-or-nothing').verdict).toBe('correct');
  });

  it('部分给分口径：命中 2/3 得 67%', () => {
    const r = grade(multi, ['A', 'B'], 'per-correct-option');
    expect(r.verdict).toBe('partial');
    expect(r.scoreAwarded).toBeCloseTo(2 / 3, 5);
  });

  it('部分给分口径：全错仍为 wrong', () => {
    expect(grade(multi, ['D'], 'per-correct-option').verdict).toBe('wrong');
  });

  it('选错清零口径：含错项即 0 分', () => {
    const r = grade(multi, ['A', 'D'], 'no-wrong-option');
    expect(r.verdict).toBe('wrong');
    expect(r.scoreAwarded).toBe(0);
  });

  it('选错清零口径：只少选则按比例给分', () => {
    const r = grade(multi, ['A'], 'no-wrong-option');
    expect(r.verdict).toBe('partial');
    expect(r.scoreAwarded).toBeCloseTo(1 / 3, 5);
  });

  it('不定项只有 1 个正确答案时，选它即满分', () => {
    const ind = q('indefinite', ['B']);
    expect(grade(ind, ['B'], 'all-or-nothing').verdict).toBe('correct');
    expect(grade(ind, ['A'], 'all-or-nothing').verdict).toBe('wrong');
  });
});

describe('summarize', () => {
  it('正确率分母排除未答与坏题', () => {
    const s = summarize([
      { verdict: 'correct', scoreAwarded: 1 },
      { verdict: 'wrong', scoreAwarded: 0 },
      { verdict: 'unanswered', scoreAwarded: 0 },
      { verdict: 'invalid', scoreAwarded: 0 },
    ]);
    expect(s.total).toBe(4);
    expect(s.accuracy).toBeCloseTo(0.5, 5);
  });

  it('部分给分按得分率折算', () => {
    const s = summarize([
      { verdict: 'correct', scoreAwarded: 1 },
      { verdict: 'partial', scoreAwarded: 0.5 },
    ]);
    expect(s.scoreRate).toBeCloseTo(0.75, 5);
  });

  it('全部未答时正确率为 0 而不是 NaN', () => {
    const s = summarize([{ verdict: 'unanswered', scoreAwarded: 0 }]);
    expect(s.accuracy).toBe(0);
    expect(s.scoreRate).toBe(0);
  });
});
