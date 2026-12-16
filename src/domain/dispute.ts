import { DISPUTE_BADGE_LABELS, DISPUTE_TYPE_LABELS, type DisputeType } from '@shared/constants';
import type { Question } from '@/schemas';

export interface DisputeMeta {
  type: DisputeType | null;
  /** 列表卡片 / 刷题页徽标展示文案 */
  badgeLabel: string;
  /** 详细分类文案 */
  typeLabel: string;
  /** 语义色调：旧法待核用琥珀色 warn，学说争议与存疑用法典红 bad */
  tone: 'warn' | 'bad';
  title: string;
}

/**
 * 统一解析题目的争议展示元数据，向下兼容仅含 `disputed: true` 而无 `disputeType` 的旧数据。
 */
export function resolveDisputeMeta(
  question: Pick<Question, 'disputed' | 'disputeType' | 'disputedNote'>,
): DisputeMeta | null {
  if (!question.disputed) return null;

  const type = question.disputeType ?? null;
  if (type === 'legacy_law') {
    return {
      type,
      badgeLabel: DISPUTE_BADGE_LABELS.legacy_law,
      typeLabel: DISPUTE_TYPE_LABELS.legacy_law,
      tone: 'warn',
      title: question.disputedNote || '该题可能涉及旧法条文，待核对现行法规定',
    };
  }

  if (type === 'doctrine_conflict') {
    return {
      type,
      badgeLabel: DISPUTE_BADGE_LABELS.doctrine_conflict,
      typeLabel: DISPUTE_TYPE_LABELS.doctrine_conflict,
      tone: 'bad',
      title: question.disputedNote || '该题存在学理争议',
    };
  }

  if (type === 'typo') {
    return {
      type,
      badgeLabel: DISPUTE_BADGE_LABELS.typo,
      typeLabel: DISPUTE_TYPE_LABELS.typo,
      tone: 'bad',
      title: question.disputedNote || '该题题干或答案存在错漏疑点',
    };
  }

  return {
    type: null,
    badgeLabel: '有争议',
    typeLabel: '有争议',
    tone: 'bad',
    title: question.disputedNote || '该题存在学理或答案争议',
  };
}
