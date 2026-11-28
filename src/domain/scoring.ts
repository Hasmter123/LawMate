/**
 * 判分器 —— 全系统唯一判定"对错"的地方。
 *
 * 设计约束（改之前先读 docs/04-评分规则.md）：
 * 1. 纯函数：不读系统时间、不碰数据库、不 import React/Dexie。
 * 2. 数据错误（`invalid`）与答错（`wrong`）严格分开：前者是题目坏了，不能算用户不会。
 * 3. `unanswered` 不等于 `wrong`：跳过不影响正确率分母，避免用跳过美化或恶化数据。
 * 4. 部分给分口径会产生 `partial`，它既不是对也不是错，统计时单独计数。
 */
import type { AttemptVerdict, QuestionType, ScoringPolicy } from '@/schemas';
import { isRubricScored } from '@/domain/questionKind';

export interface GradableQuestion {
  type: QuestionType;
  options: readonly { key: string }[];
  answerKeys: readonly string[];
}

export interface GradeResult {
  verdict: AttemptVerdict;
  /** 得分率 0–1；只有 correct 为 1。 */
  scoreAwarded: number;
  /** 便捷字段，等价于 verdict === 'correct'；统计请一律以 verdict 为准。 */
  isCorrect: boolean;
  /** 给用户看的判定说明，也用于调试。 */
  reason: string;
  /** 归一化后的正确答案，便于 UI 直接高亮。 */
  correctKeys: string[];
  /** 归一化后的用户选择。 */
  selectedKeys: string[];
  /** 数据错误时给出的具体原因，方便修题。 */
  dataError?: string;
}

function unique(keys: readonly string[]): string[] {
  return [...new Set(keys)];
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const setB = new Set(b);
  return a.every((k) => setB.has(k));
}

function fail(q: GradableQuestion, dataError: string): GradeResult {
  return {
    verdict: 'invalid',
    scoreAwarded: 0,
    isCorrect: false,
    reason: `题目数据异常：${dataError}`,
    correctKeys: unique(q.answerKeys).sort(),
    selectedKeys: [],
    dataError,
  };
}

/**
 * 判分主入口。
 * @param question 题目（只需 type/options/answerKeys）
 * @param selected 用户选择的选项编号（乱序、重复、含空白都允许，内部归一化）
 * @param policy 多选/不定项的给分口径；单选与判断不受其影响
 */
export function grade(
  question: GradableQuestion,
  selected: readonly string[],
  policy: ScoringPolicy,
): GradeResult {
  // 主观题不归这台机器判：它的分数来自 rubric 采分点自评（domain/rubric.ts）。
  // 这里显式拒绝，避免"没有选项/没有答案"被当成数据错误静默吞掉。
  if (isRubricScored(question.type)) {
    return fail(question, '主观题/法条背诵请使用 scoreRubric（domain/rubric.ts），不走客观判分器');
  }
  const optionKeys = question.options.map((o) => o.key);
  const keySet = new Set(optionKeys);
  if (keySet.size !== optionKeys.length) return fail(question, '选项编号重复');

  const rawAnswers = question.answerKeys.map((k) => k.trim()).filter((k) => k.length > 0);
  const answers = unique(rawAnswers);
  if (answers.length === 0) return fail(question, '缺少正确答案');
  if (answers.length !== rawAnswers.length) return fail(question, '正确答案编号重复');
  for (const a of answers) {
    if (!keySet.has(a)) return fail(question, `答案 ${a} 不在选项列表中`);
  }

  const minOptions = question.type === 'tf' ? 2 : 2;
  if (optionKeys.length < minOptions) return fail(question, '选项数量不足');
  if (question.type === 'tf' && optionKeys.length !== 2) return fail(question, '判断题必须恰好 2 个选项');
  if ((question.type === 'single' || question.type === 'tf') && answers.length !== 1) {
    return fail(question, '单选题/判断题只能有 1 个答案');
  }
  if (question.type === 'multi' && answers.length < 2) {
    return fail(question, '多选题至少 2 个答案（只有 1 个正确项应设为不定项）');
  }

  const rawSelected = selected.map((k) => k.trim()).filter((k) => k.length > 0);
  const selectedKeys = unique(rawSelected);
  const unknown = selectedKeys.filter((k) => !keySet.has(k));
  if (unknown.length > 0) {
    return {
      ...fail(question, `选择了不存在的选项：${unknown.join('、')}`),
      selectedKeys,
    };
  }

  if (selectedKeys.length === 0) {
    return {
      verdict: 'unanswered',
      scoreAwarded: 0,
      isCorrect: false,
      reason: '未作答',
      correctKeys: [...answers].sort(),
      selectedKeys: [],
    };
  }

  const hitCount = selectedKeys.filter((k) => answers.includes(k)).length;
  const wrongCount = selectedKeys.length - hitCount;

  // 单选与判断只有全对/全错，不受多选口径影响。
  if (question.type === 'single' || question.type === 'tf') {
    const ok = sameSet(selectedKeys, answers);
    return {
      verdict: ok ? 'correct' : 'wrong',
      scoreAwarded: ok ? 1 : 0,
      isCorrect: ok,
      reason: ok ? '回答正确' : '回答错误',
      correctKeys: [...answers].sort(),
      selectedKeys,
    };
  }

  if (policy === 'all-or-nothing') {
    const ok = sameSet(selectedKeys, answers) && wrongCount === 0;
    return {
      verdict: ok ? 'correct' : 'wrong',
      scoreAwarded: ok ? 1 : 0,
      isCorrect: ok,
      reason: ok
        ? '回答正确'
        : wrongCount > 0
          ? `含错项（错选 ${wrongCount} 个）`
          : `少选（漏选 ${answers.length - hitCount} 个）`,
      correctKeys: [...answers].sort(),
      selectedKeys,
    };
  }

  if (policy === 'no-wrong-option') {
    if (wrongCount > 0) {
      return {
        verdict: 'wrong',
        scoreAwarded: 0,
        isCorrect: false,
        reason: `含错项 ${wrongCount} 个，本题清零`,
        correctKeys: [...answers].sort(),
        selectedKeys,
      };
    }
    const score = hitCount / answers.length;
    const full = hitCount === answers.length;
    return {
      verdict: full ? 'correct' : 'partial',
      scoreAwarded: score,
      isCorrect: full,
      reason: full ? '回答正确' : `少选 ${answers.length - hitCount} 个，得 ${Math.round(score * 100)}%`,
      correctKeys: [...answers].sort(),
      selectedKeys,
    };
  }

  // per-correct-option：每选对一项即得分，错选不额外扣分（但也不加分）
  const score = hitCount / answers.length;
  if (hitCount === answers.length && wrongCount === 0) {
    return {
      verdict: 'correct',
      scoreAwarded: 1,
      isCorrect: true,
      reason: '回答正确',
      correctKeys: [...answers].sort(),
      selectedKeys,
    };
  }
  if (hitCount === 0) {
    return {
      verdict: 'wrong',
      scoreAwarded: 0,
      isCorrect: false,
      reason: wrongCount > 0 ? '所选均为错项' : '未命中正确项',
      correctKeys: [...answers].sort(),
      selectedKeys,
    };
  }
  return {
    verdict: 'partial',
    scoreAwarded: score,
    isCorrect: false,
    reason: `命中 ${hitCount}/${answers.length} 个正确项${wrongCount > 0 ? `，另有 ${wrongCount} 个错项` : ''}`,
    correctKeys: [...answers].sort(),
    selectedKeys,
  };
}

/** 一批作答的汇总口径：正确率的分子分母只算"确实判过"的题。 */
export interface GradeSummary {
  total: number;
  correct: number;
  partial: number;
  wrong: number;
  unanswered: number;
  invalid: number;
  /** correct / (correct + partial + wrong)；未答与坏题不计入。 */
  accuracy: number;
  /** 加权得分率，partial 按其得分折算。 */
  scoreRate: number;
}

export function summarize(results: readonly Pick<GradeResult, 'verdict' | 'scoreAwarded'>[]): GradeSummary {
  const s = { correct: 0, partial: 0, wrong: 0, unanswered: 0, invalid: 0 };
  let score = 0;
  for (const r of results) {
    s[r.verdict] += 1;
    score += r.scoreAwarded;
  }
  const graded = s.correct + s.partial + s.wrong;
  return {
    total: results.length,
    ...s,
    accuracy: graded === 0 ? 0 : s.correct / graded,
    scoreRate: graded === 0 ? 0 : score / graded,
  };
}
