import { Badge } from '@/components/Badge';
import { DifficultyDots } from '@/components/question/DifficultyDots';
import { resolveDisputeMeta } from '@/domain/dispute';
import { QUESTION_TYPE_LABELS, SUBJECT_LABELS } from '@shared/constants';
import type { Question } from '@/schemas';

/** 题目标签行：题型、科目、难度（点阵）、模拟/争议状态。列表与详情共用。
 *
 * `simulated` 由调用方按 `isAiSimulated(sources)` 算好传进来——列表页逐行查来源
 * 太贵，所以这里不自己查库，保持纯展示。
 */
export function QuestionMeta({
  question,
  simulated = false,
}: {
  question: Question;
  simulated?: boolean;
}) {
  const dispute = resolveDisputeMeta(question);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Badge tone="accent">{QUESTION_TYPE_LABELS[question.type]}</Badge>
      <Badge>{SUBJECT_LABELS[question.subjectId] ?? question.subjectId}</Badge>
      <DifficultyDots value={question.difficulty} />
      {simulated ? (
        <Badge tone="warn" title="AI 生成的模拟题，非真题；答案需人工核对">
          模拟题
        </Badge>
      ) : null}
      {dispute ? (
        <Badge tone={dispute.tone} title={dispute.title}>
          {dispute.badgeLabel}
        </Badge>
      ) : null}
      {question.sourceIds.length === 0 ? (
        <Badge tone="warn" title="没有来源的题不进正式练习">
          无来源
        </Badge>
      ) : null}
    </div>
  );
}
