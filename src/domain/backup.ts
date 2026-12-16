/**
 * 本地数据备份提醒与文件名格式化（纯函数，离线且完全确定性）。
 */

/** 最近一次导出备份的时间戳键名沿用 lawmate.*，兼容既有本地数据。 */
export const LAST_BACKUP_KEY = 'lawmate.lastBackupAt';
export const BACKUP_REMIND_DAYS = 7;

const MS_PER_DAY = 86_400_000;

export interface BackupReminderInput {
  questionCount: number;
  attemptCount: number;
  wrongCount: number;
  /** 最近一次成功备份的时间戳（epoch ms）；从未备份传 null */
  lastBackupAt: number | null;
  now: number;
  /** 触发提醒的天数阈值，默认 7 天 */
  thresholdDays?: number;
}

export interface BackupReminderDecision {
  remind: boolean;
  reason: 'empty' | 'recent' | 'never' | 'overdue';
  daysSinceBackup: number | null;
}

/**
 * 统一备份文件名：`fayan_backup_YYYYMMDD.json`（按本地日历日）。
 */
export function formatBackupFileName(now: number): string {
  const d = new Date(now);
  const yyyy = String(d.getFullYear());
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `fayan_backup_${yyyy}${mm}${dd}.json`;
}

/**
 * 判断是否应当提示用户备份：
 * 仅当本地已有题目或作答/错题记录，且从未备份或距上次备份已满/超过阈值天数（默认 7 天）时返回 remind=true。
 */
export function shouldRemindBackup(input: BackupReminderInput): BackupReminderDecision {
  const thresholdDays = input.thresholdDays ?? BACKUP_REMIND_DAYS;
  const hasLocalData = input.questionCount > 0 || input.attemptCount > 0 || input.wrongCount > 0;

  if (!hasLocalData) {
    return { remind: false, reason: 'empty', daysSinceBackup: null };
  }

  if (
    input.lastBackupAt === null ||
    !Number.isFinite(input.lastBackupAt) ||
    input.lastBackupAt <= 0
  ) {
    return { remind: true, reason: 'never', daysSinceBackup: null };
  }

  const elapsedMs = Math.max(0, input.now - input.lastBackupAt);
  const days = Math.floor(elapsedMs / MS_PER_DAY);

  if (days >= thresholdDays) {
    return { remind: true, reason: 'overdue', daysSinceBackup: days };
  }

  return { remind: false, reason: 'recent', daysSinceBackup: days };
}
