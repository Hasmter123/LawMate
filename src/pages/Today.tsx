/**
 * 今日：打开 app 第一屏只回答一个问题——现在做什么。
 *
 * - 优先识别未交卷会话（断点续刷），否则按「到期记忆卡 > 待攻克错题 > 新题推进」给出唯一主推入口；
 * - 7 日研习点阵与连续天数完全基于本地真实 attempts / reviewLogs 时间戳计算，绝不虚构时长；
 * - 每日一案支持轻点换一案，兼顾法学韵味与灵动交互。
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { Icon } from '@/components/Icon';
import { useOpenImport } from '@/components/import/importContext';
import { Button, Card, EmptyState, PageHead, SubjectPill } from '@/components/kit';
import { db } from '@/db/db';
import { listQuestionBanksWithStats } from '@/db/repos/questionBanks';
import { getSettings } from '@/db/repos/settings';
import { buildDailyReviewQueue, startOfLocalDay } from '@/domain/reviewQueue';
import { buildStudyPulse, pickNextAction, type StudyPulse } from '@/domain/studyPulse';

interface TodayDashboard {
  questions: number;
  wrong: number;
  due: number;
  cards: number;
  examDate: string | null;
  dailyLimit: number;
  todayAttempts: number;
  pulse: StudyPulse;
  unfinishedSession: { id: string; answered: number; total: number; mode: string } | null;
  latestBank: { name: string; remaining: number } | null;
}

const EMPTY_PULSE: StudyPulse = buildStudyPulse([]);
const EMPTY: TodayDashboard = {
  questions: 0,
  wrong: 0,
  due: 0,
  cards: 0,
  examDate: null,
  dailyLimit: 0,
  todayAttempts: 0,
  pulse: EMPTY_PULSE,
  unfinishedSession: null,
  latestBank: null,
};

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
  const [caseOffset, setCaseOffset] = useState(0);

  const data = useLiveQuery(
    async (): Promise<TodayDashboard> => {
      const now = Date.now();
      const dayStart = startOfLocalDay(now);
      const recentWindowStart = dayStart - 35 * 86_400_000;

      const [
        questions,
        wrong,
        allCards,
        recentAttempts,
        recentReviewLogs,
        settings,
        allSessions,
        banks,
      ] = await Promise.all([
        db.questions.count(),
        db.wrongItems.where('status').equals('open').count(),
        db.cards.toArray(),
        db.attempts.where('createdAt').aboveOrEqual(recentWindowStart).toArray(),
        db.reviewLogs.where('reviewedAt').aboveOrEqual(recentWindowStart).toArray(),
        getSettings(),
        db.sessions.toArray(),
        listQuestionBanksWithStats(),
      ]);

      const todayLogs = recentReviewLogs.filter((l) => l.reviewedAt >= dayStart);
      const { stats: reviewStats } = buildDailyReviewQueue(allCards, todayLogs, settings, now);
      const todayAttempts = recentAttempts.filter((a) => a.createdAt >= dayStart).length;

      const pulse = buildStudyPulse(
        [
          ...recentAttempts.map((a) => a.createdAt),
          ...recentReviewLogs.map((l) => l.reviewedAt),
        ],
        now,
      );

      // 查找最近一条尚未交卷的会话，用于首屏「断点续刷」
      const openSessions = allSessions
        .filter((s) => s.finishedAt === null && s.questionIds.length > 0)
        .sort((a, b) => b.startedAt - a.startedAt);
      const latestOpen = openSessions[0] ?? null;
      let unfinishedSession: TodayDashboard['unfinishedSession'] = null;
      if (latestOpen) {
        const answered = await db.attempts.where('sessionId').equals(latestOpen.id).count();
        unfinishedSession = {
          id: latestOpen.id,
          answered,
          total: latestOpen.questionIds.length,
          mode: latestOpen.mode,
        };
      }

      const newestBank = banks[0] ?? null;
      const latestBank = newestBank
        ? {
            name: newestBank.name,
            remaining: Math.max(0, newestBank.actualCount - newestBank.attemptedCount),
          }
        : null;

      return {
        questions,
        wrong,
        due: reviewStats.dueNow,
        cards: allCards.length,
        examDate: settings.examDate,
        dailyLimit: settings.dailyQuestionLimit,
        todayAttempts,
        pulse,
        unfinishedSession,
        latestBank,
      };
    },
    [],
    EMPTY,
  );

  const cases = useLiveQuery(() => db.cases.toArray(), [], []);
  const dayIndex = Math.floor(Date.now() / 86_400_000);
  const todayCase =
    cases.length > 0 ? cases[(dayIndex + caseOffset) % cases.length] : null;

  const nextAction = pickNextAction({
    unfinishedSession: data.unfinishedSession,
    dueCards: data.due,
    openWrongs: data.wrong,
    latestBank: data.latestBank,
    totalQuestions: data.questions,
  });

  function handleNextAction() {
    if (nextAction.to) {
      navigate(nextAction.to);
    } else {
      openImport();
    }
  }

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

      {data.examDate ? (
        <div className="flex items-center justify-between rounded-card border border-accent/25 bg-accent-soft/50 px-4 py-2.5">
          <span className="text-[12.5px] font-medium text-accent">
            距考试还有{' '}
            <span className="text-[15px] font-bold tabular-nums">
              {Math.max(0, daysUntil(data.examDate) ?? 0)}
            </span>{' '}
            天
          </span>
          <span className="text-[11.5px] text-muted lm-mono">{data.examDate}</span>
        </div>
      ) : null}

      {/* 首屏 0 犹豫主推行动卡 */}
      <Card className="border-accent/30 bg-gradient-to-br from-card to-accent-soft/30 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <span className="inline-block rounded-full bg-accent-soft px-2 py-0.5 text-[10.5px] font-semibold text-accent">
              {nextAction.badge}
            </span>
            <h2 className="mt-1.5 font-display text-[17px] leading-snug font-bold text-ink">
              {nextAction.title}
            </h2>
            <p className="mt-1 text-[12px] leading-relaxed text-muted">{nextAction.subtitle}</p>
          </div>
          <Button onClick={handleNextAction} className="shrink-0 self-center">
            {nextAction.cta}
          </Button>
        </div>
      </Card>

      {/* 今日三个核心数字 + 真实 7 日研习点阵 */}
      <Card className="space-y-3.5 p-4">
        <div className="flex items-center justify-between">
          <span className="text-[13px] font-semibold text-ink">研习状态</span>
          <span className="rounded-full bg-surface-2 px-2.5 py-0.5 text-[11px] font-medium text-ink-2 tabular-nums">
            {data.dailyLimit > 0
              ? `今日刷题 ${data.todayAttempts} / ${data.dailyLimit}`
              : data.pulse.streakDays > 0
                ? `连续 ${data.pulse.streakDays} 天 · 今日 ${data.pulse.todayCount} 次`
                : data.pulse.todayCount > 0
                  ? `今日已完成 ${data.pulse.todayCount} 次`
                  : '今日待开启'}
          </span>
        </div>

        <div className="grid grid-cols-3 divide-x divide-surface-3 text-center">
          <Link to="/review" className="lm-press rounded-lg py-1 hover:bg-surface-2/60">
            <div className="text-xl font-bold text-accent tabular-nums">{data.due}</div>
            <div className="mt-0.5 text-[11px] text-muted">到期记忆卡</div>
          </Link>
          <Link to="/review?tab=mistakes" className="lm-press rounded-lg py-1 hover:bg-surface-2/60">
            <div className="text-xl font-bold text-ink tabular-nums">{data.wrong}</div>
            <div className="mt-0.5 text-[11px] text-muted">待攻克错题</div>
          </Link>
          <Link to="/practice" className="lm-press rounded-lg py-1 hover:bg-surface-2/60">
            <div className="text-xl font-bold text-ink tabular-nums">{data.questions}</div>
            <div className="mt-0.5 text-[11px] text-muted">本地题库</div>
          </Link>
        </div>

        {/* 7 日真实研习节奏点阵 */}
        <div className="flex items-center justify-between gap-2 border-t border-surface-2 pt-3">
          <span className="text-[11px] text-faint">近 7 日</span>
          <div className="flex items-center gap-2" aria-label="近 7 日研习记录">
            {data.pulse.days.map((d) => {
              const dotClass =
                d.level === 3
                  ? 'bg-accent text-on-accent'
                  : d.level === 2
                    ? 'bg-accent/70 text-on-accent'
                    : d.level === 1
                      ? 'bg-accent-soft text-accent border border-accent/35'
                      : 'bg-surface-2 text-faint';
              return (
                <div
                  key={d.dayStart}
                  title={`${d.weekday}：${d.count} 次刷题/复习`}
                  className="flex flex-col items-center gap-1"
                >
                  <span
                    className={`flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-semibold tabular-nums transition-colors ${dotClass} ${
                      d.isToday ? 'ring-1 ring-accent/50 ring-offset-1 ring-offset-surface' : ''
                    }`}
                  >
                    {d.count > 0 ? (d.count > 99 ? '99' : d.count) : '·'}
                  </span>
                  <span className={`text-[10px] ${d.isToday ? 'font-semibold text-accent' : 'text-faint'}`}>
                    {d.weekday}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </Card>

      {data.questions === 0 ? (
        <EmptyState
          icon="sparkles"
          title="题库还是空的"
          body="可以从内置法考/课程题库一键导入，或上传自有 JSON 文件（先生成预检报告，确认后落库）。"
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

      {/* 每日一案：从库里的指导性案例轮换，支持轻点换一案 */}
      {todayCase ? (
        <Card className="p-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-semibold tracking-wide text-accent">每日一案</span>
              <SubjectPill name={todayCase.issues[0]?.split(/[/、]/)[0] ?? '案例'} />
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-faint lm-mono">
                {todayCase.caseNo || `${todayCase.year} 年`}
              </span>
              {cases.length > 1 ? (
                <button
                  type="button"
                  onClick={() => setCaseOffset((n) => n + 1)}
                  className="rounded px-1.5 py-0.5 text-[11px] text-muted hover:bg-surface-2 hover:text-ink"
                >
                  换一案
                </button>
              ) : null}
            </div>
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
        <Link to="/knowledge" className="lm-card lm-press p-3.5 transition-colors hover:border-accent/40">
          <div className="mb-1.5 flex items-center justify-between">
            <Icon name="scale" className="h-4 w-4 text-accent" />
            <span className="text-[11px] text-faint">法条 · 案例</span>
          </div>
          <div className="text-[13.5px] font-semibold text-ink">法典检索</div>
          <div className="mt-0.5 text-[11.5px] text-muted">条号直查 · 挖空背诵</div>
        </Link>
        <Link to="/review" className="lm-card lm-press p-3.5 transition-colors hover:border-accent/40">
          <div className="mb-1.5 flex items-center justify-between">
            <Icon name="brain" className="h-4 w-4 text-accent" />
            <span className="text-[11px] text-faint">SM-2</span>
          </div>
          <div className="text-[13.5px] font-semibold text-ink">记忆卡片</div>
          <div className="mt-0.5 text-[11.5px] text-muted">共 {data.cards} 张原子卡</div>
        </Link>
      </div>
    </div>
  );
}
