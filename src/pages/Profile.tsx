/**
 * 我的：学习统计 + 数据管理 + 本地隐私说明。
 *
 * "掌握度"用的是"这科练过的题里，答对过的占比"——不是估算模型，
 * 能从这个库里的数据直接算出来，说清楚口径比给一个好看的百分比重要。
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router-dom';

import { Icon } from '@/components/Icon';
import { Button, Card, PageHead } from '@/components/kit';
import { db } from '@/db/db';
import { SUBJECTS } from '@shared/constants';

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

      <Card className="space-y-3 p-4">
        <div className="flex items-center justify-between">
          <span className="text-[13.5px] font-semibold text-ink">各科题库与练习</span>
          <span className="text-[11.5px] text-faint lm-mono">
            {data?.questions ?? 0} 题 · {data?.attempts ?? 0} 次作答
          </span>
        </div>
        {rows.length === 0 ? (
          <p className="text-[12.5px] text-muted">
            还没有题目。导入题库后，这里会按科目显示题量与练习进度。
          </p>
        ) : (
          <div className="space-y-2.5">
            {rows.map((r) => {
              const pct = r.total > 0 ? Math.round((r.practiced / r.total) * 100) : 0;
              return (
                <div key={r.code}>
                  <div className="mb-1 flex justify-between text-[12px]">
                    <span className="font-medium text-ink">{r.name}</span>
                    <span className="text-muted tabular-nums">
                      练过 {r.practiced}/{r.total} · 对 {r.correct}
                    </span>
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

      <Card className="divide-y divide-surface-2 overflow-hidden p-0">
        <Link
          to="/stats"
          className="flex items-center justify-between p-4 text-left transition-colors hover:bg-paper"
        >
          <span className="flex items-center gap-3">
            <Icon name="stats" className="h-4 w-4 text-accent" />
            <span>
              <span className="block text-[13.5px] font-medium text-ink">详细统计</span>
              <span className="block text-[11.5px] text-muted">正确率、分科目、复习进度</span>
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
              <span className="block text-[11.5px] text-muted">标准 JSON，随时迁移</span>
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
              <span className="block text-[11.5px] text-muted">评分口径、每日上限、显示偏好</span>
            </span>
          </span>
          <Icon name="chevronRight" className="h-4 w-4 text-faint" />
        </Link>

        <div className="flex items-center justify-between p-4">
          <span className="flex items-center gap-3">
            <Icon name="shield" className="h-4 w-4 text-good" />
            <span>
              <span className="block text-[13.5px] font-medium text-ink">本地隐私存储</span>
              <span className="block text-[11.5px] text-muted">数据在本机 IndexedDB，不上传服务器</span>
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
        <span>LawMate · 全部数据只存在这台设备</span>
        <Button variant="ghost" className="!px-2 !py-1 !text-[11px]" onClick={() => window.location.reload()}>
          重新载入
        </Button>
      </div>
    </div>
  );
}
