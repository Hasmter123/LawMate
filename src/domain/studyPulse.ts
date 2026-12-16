/**
 * 真实研习节奏与「下一步行动」推导（纯函数，绝不编造估算时长）。
 *
 * 所有数字均来自真实的 attempts 与 reviewLogs 时间戳：
 * - 7 日点阵：展示最近 7 个自然日的真实刷题 + 复习卡总量；
 * - 连续研习天数：从今天（或昨天，若今天刚打开还没开始）向前连续有记录的天数；
 * - 智能下一步：优先续刷未交卷会话 → 到期记忆卡 → 待攻克错题 → 最新题库未刷题。
 */
import { startOfLocalDay } from '@/domain/reviewQueue';

const DAY_MS = 86_400_000;
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'] as const;

export interface PulseDay {
  dayStart: number;
  weekday: string;
  count: number;
  /** 0 = 无记录，1 = 轻度(1-9)，2 = 标准(10-29)，3 = 专注(30+) */
  level: 0 | 1 | 2 | 3;
  isToday: boolean;
}

export interface StudyPulse {
  days: PulseDay[];
  todayCount: number;
  streakDays: number;
}

function toLevel(count: number): 0 | 1 | 2 | 3 {
  if (count <= 0) return 0;
  if (count < 10) return 1;
  if (count < 30) return 2;
  return 3;
}

export function buildStudyPulse(
  activityTimestamps: readonly number[],
  now: number = Date.now(),
): StudyPulse {
  const todayStart = startOfLocalDay(now);
  const countsByDay = new Map<number, number>();

  for (const ts of activityTimestamps) {
    if (!Number.isFinite(ts) || ts <= 0) continue;
    const d = startOfLocalDay(ts);
    countsByDay.set(d, (countsByDay.get(d) ?? 0) + 1);
  }

  const days: PulseDay[] = [];
  for (let offset = 6; offset >= 0; offset -= 1) {
    const dayStart = todayStart - offset * DAY_MS;
    const date = new Date(dayStart);
    const count = countsByDay.get(dayStart) ?? 0;
    days.push({
      dayStart,
      weekday: offset === 0 ? '今' : WEEKDAYS[date.getDay()]!,
      count,
      level: toLevel(count),
      isToday: offset === 0,
    });
  }

  const todayCount = countsByDay.get(todayStart) ?? 0;

  // 连续天数：如果今天已有记录从今天起算，否则允许昨天接续（避免早上刚起床显示断签）
  let cursor = todayCount > 0 ? todayStart : todayStart - DAY_MS;
  let streakDays = 0;
  while ((countsByDay.get(cursor) ?? 0) > 0) {
    streakDays += 1;
    cursor -= DAY_MS;
  }

  return { days, todayCount, streakDays };
}

export interface NextActionInput {
  unfinishedSession: { id: string; answered: number; total: number; mode: string } | null;
  dueCards: number;
  openWrongs: number;
  latestBank: { name: string; remaining: number } | null;
  totalQuestions: number;
}

export interface NextAction {
  kind: 'resume' | 'cards' | 'wrongbook' | 'latest_bank' | 'practice' | 'import';
  badge: string;
  title: string;
  subtitle: string;
  cta: string;
  to: string | null;
}

export function pickNextAction(input: NextActionInput): NextAction {
  if (input.unfinishedSession && input.unfinishedSession.total > 0) {
    const { id, answered, total, mode } = input.unfinishedSession;
    const modeLabel = mode === 'wrongbook' ? '错题重刷' : mode === 'exam' ? '模拟考试' : '日常刷题';
    return {
      kind: 'resume',
      badge: '断点续刷',
      title: `继续未完成的${modeLabel}`,
      subtitle: `已作答 ${answered} / ${total} 题，回到上次离开的位置`,
      cta: '继续作答',
      to: `/practice/session/${id}`,
    };
  }

  if (input.dueCards > 0) {
    return {
      kind: 'cards',
      badge: '今日优先',
      title: `清空 ${input.dueCards} 张到期记忆卡`,
      subtitle: '趁记忆曲线临界点快速过一遍核心规范与踩坑提示',
      cta: '开始记忆',
      to: '/review',
    };
  }

  if (input.openWrongs > 0) {
    return {
      kind: 'wrongbook',
      badge: '错题攻坚',
      title: `重刷 ${input.openWrongs} 道待攻克错题`,
      subtitle: '选项自动乱序防背位置，连对两次自动移出错题池',
      cta: '错题重刷',
      to: '/review?tab=mistakes',
    };
  }

  if (input.latestBank && input.latestBank.remaining > 0) {
    return {
      kind: 'latest_bank',
      badge: '新题推进',
      title: `刷「${input.latestBank.name}」`,
      subtitle: `还有 ${input.latestBank.remaining} 道未刷新题，打开即可开练`,
      cta: '去刷一组',
      to: '/practice?start=1',
    };
  }

  if (input.totalQuestions > 0) {
    return {
      kind: 'practice',
      badge: '保持手感',
      title: '随机抽一组题检验掌握度',
      subtitle: `本地共有 ${input.totalQuestions} 道可用题目，随时可开练`,
      cta: '开始刷题',
      to: '/practice?start=1',
    };
  }

  return {
    kind: 'import',
    badge: '开始使用',
    title: '载入你的第一份法学题库',
    subtitle: '支持内置法考/课程题库一键导入，或粘贴自有 JSON',
    cta: '导入题库',
    to: null,
  };
}
