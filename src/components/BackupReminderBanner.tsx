import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { db } from '@/db/db';
import { LAST_BACKUP_KEY, shouldRemindBackup } from '@/domain/backup';

function readLastBackupAt(): number | null {
  const raw = localStorage.getItem(LAST_BACKUP_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/**
 * 轻量琥珀色备份提醒条（「我的」与「设置」页共用，不做卡片嵌套）。
 * 仅当本地已有题目或作答/错题记录，且超过 7 天未备份或从未备份时展示。
 */
export function BackupReminderBanner() {
  const [lastBackupAt, setLastBackupAt] = useState<number | null>(() => readLastBackupAt());

  const counts = useLiveQuery(
    async () => {
      const [questionCount, attemptCount, wrongCount] = await Promise.all([
        db.questions.count(),
        db.attempts.count(),
        db.wrongItems.count(),
      ]);
      return { questionCount, attemptCount, wrongCount };
    },
    [],
    { questionCount: 0, attemptCount: 0, wrongCount: 0 },
  );

  useEffect(() => {
    const sync = () => setLastBackupAt(readLastBackupAt());
    window.addEventListener('focus', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('focus', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const decision = shouldRemindBackup({
    ...counts,
    lastBackupAt,
    now: Date.now(),
  });

  if (!decision.remind) return null;

  return (
    <div
      role="status"
      className="flex items-center justify-between gap-3 rounded-card border border-warn/30 bg-warn-soft px-4 py-3"
    >
      <p className="min-w-0 text-[12.5px] font-medium text-warn">
        {decision.reason === 'never'
          ? '本地已有学习数据但尚未备份，清缓存可能丢失数据'
          : `距上次备份已过 ${decision.daysSinceBackup} 天，建议及时导出备份`}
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
