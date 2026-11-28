/**
 * 我的：学习统计 + 数据管理 + 本地隐私说明。
 *
 * "掌握度"用的是"这科练过的题里，答对过的占比"——不是估算模型，
 * 能从这个库里的数据直接算出来，说清楚口径比给一个好看的百分比重要。
 */
import { Capacitor } from '@capacitor/core';
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { Icon } from '@/components/Icon';
import { Button, Card, PageHead } from '@/components/kit';
import { db } from '@/db/db';
import { getSettings, updateSettings } from '@/db/repos/settings';
import { SUBJECTS } from '@shared/constants';

/** 最近一次导出备份的时间戳键名沿用 lawmate.*：显示名改了，本地键不改，老用户才不会丢提醒。 */
const LAST_BACKUP_KEY = 'lawmate.lastBackupAt';
const BACKUP_REMIND_DAYS = 7;

function BackupReminder() {
  const [last, setLast] = useState<number | null>(() => {
    const raw = localStorage.getItem(LAST_BACKUP_KEY);
    return raw ? Number(raw) : null;
  });

  useEffect(() => {
    const onFocus = () => {
      const raw = localStorage.getItem(LAST_BACKUP_KEY);
      setLast(raw ? Number(raw) : null);
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  const days = last === null ? null : Math.floor((Date.now() - last) / 86_400_000);
  const stale = days === null || days >= BACKUP_REMIND_DAYS;
  if (!stale) return null;

  return (
    <div className="flex items-center justify-between gap-3 rounded-card border border-warn/30 bg-warn-soft px-4 py-3">
      <p className="min-w-0 text-[12.5px] font-medium text-warn">
        {days === null ? '还没备份过，清缓存会丢数据' : `距上次备份已过 ${days} 天`}
      </p>
      <Link
        to="/settings/data"
        className="shrink-0 rounded-ctl bg-warn px-3 py-1.5 text-[12px] font-semibold text-white"
      >
        立即备份
      </Link>
    </div>
  );
}

/**
 * iOS 浏览器（Safari）用户未装原生包时，提示「分享 → 添加到主屏幕」获得离线体验。
 * 已运行在 Capacitor 原生壳或主屏幕 PWA 里时不显示；关掉一次就不再烦。
 */
const PWA_TIP_KEY = 'lawmate.iosTipDismissed';

function IosInstallTip() {
  const [hidden, setHidden] = useState(() => localStorage.getItem(PWA_TIP_KEY) === '1');

  if (Capacitor.isNativePlatform()) return null;
  const isIos =
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  // jsdom 里没有 matchMedia（测试会直接抛），所以先判存在再用
  const standalone =
    (typeof window.matchMedia === 'function' &&
      window.matchMedia('(display-mode: standalone)').matches) ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (hidden || !isIos || standalone) return null;

  return (
    <div className="flex items-start justify-between gap-3 rounded-card border border-line bg-card px-4 py-3">
      <p className="min-w-0 text-[12.5px] leading-relaxed text-ink-2">
        在 Safari 点<span className="font-medium text-accent">分享 → 添加到主屏幕</span>，即可离线使用。
      </p>
      <button
        type="button"
        aria-label="不再提示"
        onClick={() => {
          localStorage.setItem(PWA_TIP_KEY, '1');
          setHidden(true);
        }}
        className="shrink-0 text-[11.5px] text-faint"
      >
        知道了
      </button>
    </div>
  );
}

function ExamPlanCard() {
  const settings = useLiveQuery(() => getSettings(), []);
  const [saving, setSaving] = useState(false);

  async function patch(next: { examDate?: string | null; dailyQuestionLimit?: number }) {
    setSaving(true);
    try {
      await updateSettings(next);
    } finally {
      setSaving(false);
    }
  }

  // 倒计时用「天数」表示，落库还是 examDate（YYYY-MM-DD），避免存"还剩几天"这种会过期的数值
  const daysLeft = (() => {
    if (!settings?.examDate) return 0;
    const target = new Date(`${settings.examDate}T00:00:00`);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return Math.max(0, Math.round((target.getTime() - today.getTime()) / 86_400_000));
  })();

  function setDays(next: number) {
    const target = new Date();
    target.setHours(0, 0, 0, 0);
    target.setDate(target.getDate() + Math.max(0, next));
    const iso = `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}-${String(target.getDate()).padStart(2, '0')}`;
    void patch({ examDate: iso });
  }

  return (
    <Card className="p-4">
      <div className="mb-3 flex items-center justify-between">
        <span className="text-[13.5px] font-semibold text-ink">备考目标与每日上限</span>
        <span className="text-[11.5px] font-medium text-accent">
          倒计时 {daysLeft} 天
        </span>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Stepper
          label="倒计时（天）"
          value={daysLeft}
          min={0}
          max={730}
          step={1}
          busy={saving}
          onChange={setDays}
        />
        <Stepper
          label="日刷题上限"
          value={settings?.dailyQuestionLimit ?? 0}
          min={0}
          max={500}
          step={10}
          busy={saving}
          onChange={(next) => void patch({ dailyQuestionLimit: next })}
        />
      </div>
    </Card>
  );
}

/** 步进器：数字两侧加减，比裸输入框少一次弹键盘，也少一堆校验文案。 */
function Stepper({
  label,
  value,
  min,
  max,
  step,
  busy,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  busy: boolean;
  onChange: (next: number) => void;
}) {
  const clamp = (n: number) => Math.max(min, Math.min(max, n));
  return (
    <div className="rounded-ctl border border-line bg-paper px-3 py-2">
      <p className="text-[11.5px] text-muted">{label}</p>
      <div className="mt-1 flex items-center justify-between gap-2">
        <button
          type="button"
          aria-label={`${label} 减少`}
          disabled={busy || value <= min}
          onClick={() => onChange(clamp(value - step))}
          className="flex h-8 w-8 items-center justify-center rounded-full border border-line bg-card text-ink-2 disabled:opacity-40"
        >
          −
        </button>
        <span className="text-[15px] font-semibold tabular-nums text-ink">{value}</span>
        <button
          type="button"
          aria-label={`${label} 增加`}
          disabled={busy || value >= max}
          onClick={() => onChange(clamp(value + step))}
          className="flex h-8 w-8 items-center justify-center rounded-full border border-line bg-card text-ink-2 disabled:opacity-40"
        >
          +
        </button>
      </div>
    </div>
  );
}

interface SubjectRow {
  code: string;
  name: string;
  total: number;
  practiced: number;
  correct: number;
}

export default function Profile() {
  const data = useLiveQuery(async () => {
    const [questions, attempts, statutes, cases, wrong] = await Promise.all([
      db.questions.toArray(),
      db.attempts.toArray(),
      db.statutes.count(),
      db.cases.count(),
      db.wrongItems.where('status').equals('open').count(),
    ]);

    // attempts 只记 questionId，科目要从题目回查（作答记录不冗余科目，避免两处不一致）
    const subjectOf = new Map(questions.map((q) => [q.id, q.subjectId]));
    const bySubject = new Map<string, SubjectRow>();
    for (const s of SUBJECTS) {
      bySubject.set(s.code, { code: s.code, name: s.name, total: 0, practiced: 0, correct: 0 });
    }
    for (const q of questions) {
      const row = bySubject.get(q.subjectId);
      if (!row) continue;
      row.total += 1;
      if (q.stats.attempts > 0) row.practiced += 1;
    }
    for (const a of attempts) {
      if (a.verdict !== 'correct') continue;
      const row = bySubject.get(subjectOf.get(a.questionId) ?? '');
      if (row) row.correct += 1;
    }

    const rows = [...bySubject.values()]
      .filter((r) => r.total > 0)
      .sort((a, b) => b.total - a.total);

    return {
      rows,
      questions: questions.length,
      attempts: attempts.length,
      statutes,
      cases,
      wrong,
    };
  }, []);

  const rows = data?.rows ?? [];

  return (
    <div className="space-y-4 lm-fade-in">
      <PageHead title="学习统计与设置" />

      <IosInstallTip />
      <BackupReminder />

      <Card className="space-y-3 p-4">
        <div className="flex items-center justify-between">
          <span className="text-[13.5px] font-semibold text-ink">各科题库与练习</span>
          <span className="text-[11.5px] text-faint lm-mono">{data?.questions ?? 0} 题</span>
        </div>
        {rows.length === 0 ? (
          <p className="text-[12.5px] text-muted">还没有题目</p>
        ) : (
          <div className="space-y-2.5">
            {rows.map((r) => {
              const pct = r.total > 0 ? Math.round((r.practiced / r.total) * 100) : 0;
              return (
                <div key={r.code}>
                  <div className="mb-1 flex justify-between text-[12px]">
                    <span className="font-medium text-ink">{r.name}</span>
                    <span className="text-muted tabular-nums">{pct}%</span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-surface-2">
                    <div
                      className="h-full rounded-full bg-accent"
                      style={{ width: `${pct === 0 ? 0 : Math.max(pct, 2)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      <ExamPlanCard />

      <Card className="divide-y divide-surface-2 overflow-hidden p-0">
        <Link
          to="/stats"
          className="flex items-center justify-between p-4 text-left transition-colors hover:bg-paper"
        >
          <span className="flex items-center gap-3">
            <Icon name="stats" className="h-4 w-4 text-accent" />
            <span>
              <span className="block text-[13.5px] font-medium text-ink">详细统计</span>
              <span className="block text-[11.5px] text-muted">正确率与复习进度</span>
            </span>
          </span>
          <Icon name="chevronRight" className="h-4 w-4 text-faint" />
        </Link>

        <Link
          to="/settings/data"
          className="flex items-center justify-between p-4 text-left transition-colors hover:bg-paper"
        >
          <span className="flex items-center gap-3">
            <Icon name="upload" className="h-4 w-4 text-accent" />
            <span>
              <span className="block text-[13.5px] font-medium text-ink">备份与导入导出</span>
              <span className="block text-[11.5px] text-muted">标准 JSON</span>
            </span>
          </span>
          <Icon name="chevronRight" className="h-4 w-4 text-faint" />
        </Link>

        <Link
          to="/settings"
          className="flex items-center justify-between p-4 text-left transition-colors hover:bg-paper"
        >
          <span className="flex items-center gap-3">
            <Icon name="settings" className="h-4 w-4 text-accent" />
            <span>
              <span className="block text-[13.5px] font-medium text-ink">系统设置</span>
              <span className="block text-[11.5px] text-muted">评分口径与外观</span>
            </span>
          </span>
          <Icon name="chevronRight" className="h-4 w-4 text-faint" />
        </Link>

        <div className="flex items-center justify-between p-4">
          <span className="flex items-center gap-3">
            <Icon name="shield" className="h-4 w-4 text-good" />
            <span>
              <span className="block text-[13.5px] font-medium text-ink">本地隐私存储</span>
              <span className="block text-[11.5px] text-muted">只存本机</span>
            </span>
          </span>
          <span className="rounded-full bg-good-soft px-2 py-0.5 text-[11px] font-medium text-good">
            已启用
          </span>
        </div>
      </Card>

      <Card className="p-4">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[13.5px] font-semibold text-ink">内置法条与案例</span>
          <Link to="/knowledge" className="text-[11.5px] font-medium text-accent">
            去查看 →
          </Link>
        </div>
        <div className="grid grid-cols-3 divide-x divide-surface-3 text-center">
          <div>
            <div className="text-base font-bold text-ink tabular-nums">{data?.statutes ?? 0}</div>
            <div className="text-[11px] text-muted">条文</div>
          </div>
          <div>
            <div className="text-base font-bold text-ink tabular-nums">{data?.cases ?? 0}</div>
            <div className="text-[11px] text-muted">案例</div>
          </div>
          <div>
            <div className="text-base font-bold text-ink tabular-nums">{data?.wrong ?? 0}</div>
            <div className="text-[11px] text-muted">待消错题</div>
          </div>
        </div>
      </Card>

      <div className="flex items-center justify-between px-1 pt-1 text-[11px] text-faint">
        <span>法研 · 全部数据只存在这台设备</span>
        <Button variant="ghost" className="!px-2 !py-1 !text-[11px]" onClick={() => window.location.reload()}>
          重新载入
        </Button>
      </div>
    </div>
  );
}
