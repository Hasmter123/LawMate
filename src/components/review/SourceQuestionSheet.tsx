/**
 * 关联原题回溯抽屉：在 SM-2 记忆卡片背面点击「查看关联原题」时弹出，
 * 展示完整原题干、选项、正确答案与解析，不跳离当前复习队列。
 */
import { useLiveQuery } from 'dexie-react-hooks';

import { Badge } from '@/components/Badge';
import { Button, Sheet, SubjectPill } from '@/components/kit';
import { db } from '@/db/db';
import { QUESTION_TYPE_LABELS, SUBJECT_LABELS } from '@shared/constants';

export function SourceQuestionSheet({
  questionId,
  onClose,
}: {
  questionId: string | null;
  onClose: () => void;
}) {
  const question = useLiveQuery(
    async () => (questionId ? ((await db.questions.get(questionId)) ?? null) : null),
    [questionId],
  );

  return (
    <Sheet
      open={Boolean(questionId)}
      onClose={onClose}
      title="关联原题回溯"
      footer={
        <div className="flex justify-end">
          <Button
            variant="ghost"
            onClick={onClose}
            className="min-h-[48px] min-w-[48px] shrink-0 whitespace-nowrap"
          >
            返回记忆卡
          </Button>
        </div>
      }
    >
      {!questionId ? null : question === undefined ? (
        <p className="py-4 text-center text-xs text-muted">正在加载原题…</p>
      ) : !question ? (
        <p className="rounded-ctl border border-line bg-surface-2/40 px-3.5 py-4 text-xs leading-relaxed text-muted">
          该记忆卡关联的原题已不在本地题库中（可能所属题库已被删除并解除关联）。
        </p>
      ) : (
        <div className="space-y-3.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <SubjectPill name={SUBJECT_LABELS[question.subjectId] ?? question.subjectId} />
            <Badge tone="accent">{QUESTION_TYPE_LABELS[question.type]}</Badge>
          </div>

          <div className="rounded-ctl border border-line bg-surface p-3.5">
            <p className="lm-prose text-[13.5px] leading-relaxed font-medium whitespace-pre-wrap text-ink">
              {question.stem}
            </p>
          </div>

          {question.options.length > 0 ? (
            <ul className="space-y-1.5">
              {question.options.map((o) => {
                const isAnswer = question.answerKeys.includes(o.key);
                return (
                  <li
                    key={o.key}
                    className={`rounded-ctl border px-3 py-2 text-[12.5px] leading-relaxed ${
                      isAnswer
                        ? 'border-good/50 bg-good/10 text-ink'
                        : 'border-line bg-card text-ink-2'
                    }`}
                  >
                    <span
                      className={`mr-2 inline-block font-semibold ${
                        isAnswer ? 'text-good' : 'text-muted'
                      }`}
                    >
                      {o.key}.
                    </span>
                    <span className="whitespace-pre-wrap">{o.text}</span>
                    {o.explain ? (
                      <p className="mt-1 text-[11.5px] text-muted">{o.explain}</p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : null}

          {question.answerKeys.length > 0 ? (
            <p className="text-xs">
              <span className="text-muted">正确答案：</span>
              <strong className="font-semibold text-good">
                {question.answerKeys.join('、')}
              </strong>
            </p>
          ) : null}

          {question.analysis ? (
            <div className="rounded-ctl border border-line bg-surface-2/40 p-3">
              <p className="mb-1 text-[11.5px] font-medium text-muted">原题解析</p>
              <p className="lm-prose text-[12.5px] leading-relaxed whitespace-pre-wrap text-ink-2">
                {question.analysis}
              </p>
            </div>
          ) : null}
        </div>
      )}
    </Sheet>
  );
}
