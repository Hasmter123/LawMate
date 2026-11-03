import { Badge } from '@/components/Badge';
import { QUESTION_TYPE_LABELS, SUBJECT_LABELS } from '@shared/constants';
import type { Question } from '@/schemas';

/** 题目标签行：题型、科目、难度、审核/争议状态。列表与详情共用。 */
export function QuestionMeta({ question }: { question: Question }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Badge tone="accent">{QUESTION_TYPE_LABELS[question.type]}</Badge>
      <Badge>{SUBJECT_LABELS[question.subjectId] ?? question.subjectId}</Badge>
      <Badge title="难度 1–5">难度 {question.difficulty}</Badge>
      {question.reviewStatus === 'draft' ? <Badge tone="warn">待审核</Badge> : null}
      {question.reviewStatus === 'rejected' ? <Badge tone="bad">已驳回</Badge> : null}
      {question.disputed ? (
        <Badge tone="bad" title={question.disputedNote || '该题存在学理或答案争议'}>
          有争议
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
