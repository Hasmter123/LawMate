/**
 * 今日：打开 app 第一屏只回答一个问题——现在做什么。
 *
 * 三块就够：今天要清的量（到期卡 / 待消错 / 题库规模）、今日一案、两条捷径。
 * 不放进度环、不放"本周学习 4.5 小时"这类估算数字：本地没有可靠的时长数据，
 * 编一个出来只会让人不信任其余数字。
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { getSettings } from '@/db/repos/settings';
import { Link, useNavigate } from 'react-router-dom';

import { Icon } from '@/components/Icon';
import { useOpenImport } from '@/components/import/importContext';
import { Button, Card, EmptyState, PageHead, SubjectPill } from '@/components/kit';
import { db } from '@/db/db';
import { buildDailyReviewQueue, startOfLocalDay } from '@/domain/reviewQueue';

const EMPTY = { questions: 0, wrong: 0, due: 0, cards: 0, attempts: 0, correct: 0 };

/** 距考试还有几天：按"日期"相减，不是按 24 小时窗口，否则今天下午设置会少一天。 */
function daysUntil(examDate: string, now = new Date()): number | null {
  const target = new Date(`${examDate}T00:00:00`);
  if (Number.isNaN(target.getTime())) return null;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target.getTime() - today.getTime()) / 86_400_000);
}

function formatDate(now: Date): string {
  const week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][now.getDay()];
  return `${now.getMonth() + 1}月${now.getDate()}日 ${week}`;
}

export default function Today() {
  const navigate = useNavigate();
  const openImport = useOpenImport();

  const stats = useLiveQuery(async () => {
    const now = Date.now();
    const dayStart = startOfLocalDay(now);
    const [questions, wrong, allCards, todayLogs, settings, attempts] = await Promise.all([
      db.questions.count(),
      db.wrongItems.where('status').equals('open').count(),
      db.cards.toArray(),
      db.reviewLogs.where('reviewedAt').aboveOrEqual(dayStart).toArray(),
      getSettings(),
      db.attempts.toArray(),
    ]);
    const { stats: reviewStats } = buildDailyReviewQueue(allCards, todayLogs, settings, now);
    return {
      questions,
      wrong,
      cards: allCards.length,
      due: reviewStats.dueNow,
      attempts: attempts.length,
      correct: attempts.filter((a) => a.verdict === 'correct').length,
    };
  }, [], EMPTY);

  // 备考目标与今日进度：倒计时按日期算，今日进度只数今天的作答
  const plan = useLiveQuery(async () => {
    const settings = await getSettings();
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const todayCount = await db.attempts.where('createdAt').aboveOrEqual(start.getTime()).count();
    return { examDate: settings.examDate, limit: settings.dailyQuestionLimit, todayCount };
  }, [], { examDate: null as string | null, limit: 0, todayCount: 0 });

  const cases = useLiveQuery(() => db.cases.toArray(), [], []);
  // 每日一案按"当年第几天"轮换：同一天打开看到的是同一个案子，第二天换一个
  const dayIndex = Math.floor(Date.now() / 86_400_000);
  const todayCase = cases.length > 0 ? cases[dayIndex % cases.length] : null;

  const accuracy = stats.attempts > 0 ? Math.round((stats.correct / stats.attempts) * 100) : 0;

  return (
    <div className="space-y-4 lm-fade-in">
      <PageHead
        eyebrow={formatDate(new Date())}
        title="今日研习"
        actions={
          <Button onClick={() => navigate('/practice?start=1')}>
            <Icon name="play" className="h-3.5 w-3.5" />
            开始刷题
          </Button>
        }
      />

      {plan.examDate ? (
        <div className="flex items-center justify-between rounded-card border border-accent/25 bg-accent-soft/50 px-4 py-2.5">
          <span className="text-[12.5px] font-medium text-accent">
            距考试还有 <span className="text-[15px] font-bold tabular-nums">{Math.max(0, daysUntil(plan.examDate) ?? 0)}</span> 天
          </span>
          <span className="text-[11.5px] text-muted lm-mono">{plan.examDate}</span>
        </div>
      ) : null}

      {/* 今日三个数字：都是"今天真正会去点"的东西，不是装饰 */}
      <Card className="p-4">
        <div className="mb-3 flex items-center justify-between">
          <span className="text-[13px] font-semibold text-ink">今日学习计划</span>
          <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent">
            {plan.limit > 0
              ? `今日 ${plan.todayCount} / ${plan.limit}`
              : stats.attempts > 0
                ? `已作答 ${stats.attempts} 次 · 正确率 ${accuracy}%`
                : '还没开始'}
          </span>
        </div>
        <div className="grid grid-cols-3 divide-x divide-surface-3 text-center">
          <Link to="/review" className="py-1">
            <div className="text-xl font-bold text-accent tabular-nums">{stats.due}</div>
            <div className="mt-0.5 text-[11px] text-muted">到期记忆卡</div>
          </Link>
          <Link to="/review?tab=mistakes" className="py-1">
            <div className="text-xl font-bold text-ink tabular-nums">{stats.wrong}</div>
            <div className="mt-0.5 text-[11px] text-muted">待消错题</div>
          </Link>
          <Link to="/practice" className="py-1">
            <div className="text-xl font-bold text-ink tabular-nums">{stats.questions}</div>
            <div className="mt-0.5 text-[11px] text-muted">本地题库</div>
          </Link>
        </div>
      </Card>

      {stats.questions === 0 ? (
        <EmptyState
          icon="sparkles"
          title="题库还是空的"
          body="题库当前为空。可以导入自有 JSON 题库（导入前会先生成预检报告：题量、重复题干、缺失来源），或先浏览内置法条与指导案例。"
          action={
            <div className="flex gap-2">
              <Button onClick={openImport}>导入 JSON 题库</Button>
              <Button variant="ghost" onClick={() => navigate('/knowledge')}>
                先看案例法条
              </Button>
            </div>
          }
        />
      ) : null}

      {/* 每日一案：从库里的指导性案例轮换，不编案子 */}
      {todayCase ? (
        <Card className="p-4">
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-semibold tracking-wide text-accent">每日一案</span>
              <SubjectPill name={todayCase.issues[0]?.split(/[/、]/)[0] ?? '案例'} />
            </div>
            <span className="text-[11px] text-faint lm-mono">
              {todayCase.caseNo || `${todayCase.year} 年`}
            </span>
          </div>
          <h3 className="font-display text-[15px] leading-snug font-bold text-ink">
            {todayCase.title}
          </h3>
          <p className="lm-prose mt-1.5 line-clamp-2 text-[12.5px] leading-relaxed text-muted">
            {todayCase.holding}
          </p>
          <div className="mt-3 flex items-center justify-between border-t border-surface-2 pt-2.5">
            <span className="truncate text-[11px] text-faint">{todayCase.court}</span>
            <Link
              to="/knowledge?tab=cases"
              className="inline-flex shrink-0 items-center gap-1 text-[12.5px] font-semibold text-accent"
            >
              研读裁判要旨
              <Icon name="arrowRight" className="h-3.5 w-3.5" />
            </Link>
          </div>
        </Card>
      ) : null}

      <div className="grid grid-cols-2 gap-3">
        <Link to="/knowledge" className="lm-card p-3.5 transition-colors hover:border-accent/40">
          <div className="mb-1.5 flex items-center justify-between">
            <Icon name="scale" className="h-4 w-4 text-accent" />
            <span className="text-[11px] text-faint">法条 · 案例</span>
          </div>
          <div className="text-[13.5px] font-semibold text-ink">法典检索</div>
          <div className="mt-0.5 text-[11.5px] text-muted">支持条号与关键词</div>
        </Link>
        <Link to="/review" className="lm-card p-3.5 transition-colors hover:border-accent/40">
          <div className="mb-1.5 flex items-center justify-between">
            <Icon name="brain" className="h-4 w-4 text-accent" />
            <span className="text-[11px] text-faint">SM-2</span>
          </div>
          <div className="text-[13.5px] font-semibold text-ink">记忆卡片</div>
          <div className="mt-0.5 text-[11.5px] text-muted">共 {stats.cards} 张</div>
        </Link>
      </div>
    </div>
  );
}
