import { describe, expect, it } from 'vitest';

import { BACKUP_REMIND_DAYS, formatBackupFileName, shouldRemindBackup } from '@/domain/backup';

const DAY_MS = 86_400_000;

describe('formatBackupFileName（备份文件名格式）', () => {
  it('生成统一格式 fayan_backup_YYYYMMDD.json 且月日补零', () => {
    const dt = new Date(2026, 2, 5, 14, 30, 0).getTime(); // 2026-03-05
    expect(formatBackupFileName(dt)).toBe('fayan_backup_20260305.json');

    const dt2 = new Date(2026, 10, 29, 22, 0, 0).getTime(); // 2026-11-29
    expect(formatBackupFileName(dt2)).toBe('fayan_backup_20261129.json');
  });
});

describe('shouldRemindBackup（纯函数备份提醒判断）', () => {
  const now = new Date(2026, 10, 29, 12, 0, 0).getTime();

  it('空库（无题目、无作答、无错题）时不提醒，即使从未备份', () => {
    expect(
      shouldRemindBackup({
        questionCount: 0,
        attemptCount: 0,
        wrongCount: 0,
        lastBackupAt: null,
        now,
      }),
    ).toEqual({ remind: false, reason: 'empty', daysSinceBackup: null });
  });

  it('有题目或作答/错题记录且从未备份时提醒', () => {
    expect(
      shouldRemindBackup({
        questionCount: 10,
        attemptCount: 0,
        wrongCount: 0,
        lastBackupAt: null,
        now,
      }),
    ).toEqual({ remind: true, reason: 'never', daysSinceBackup: null });

    expect(
      shouldRemindBackup({
        questionCount: 0,
        attemptCount: 1,
        wrongCount: 0,
        lastBackupAt: Number.NaN,
        now,
      }),
    ).toEqual({ remind: true, reason: 'never', daysSinceBackup: null });
  });

  it('7 天内备份过不提醒；达到或超过 7 天触发提醒', () => {
    const sixDaysAgo = now - (BACKUP_REMIND_DAYS - 1) * DAY_MS;
    expect(
      shouldRemindBackup({
        questionCount: 40,
        attemptCount: 5,
        wrongCount: 2,
        lastBackupAt: sixDaysAgo,
        now,
      }),
    ).toEqual({ remind: false, reason: 'recent', daysSinceBackup: 6 });

    const sevenDaysAgo = now - BACKUP_REMIND_DAYS * DAY_MS;
    expect(
      shouldRemindBackup({
        questionCount: 40,
        attemptCount: 5,
        wrongCount: 2,
        lastBackupAt: sevenDaysAgo,
        now,
      }),
    ).toEqual({ remind: true, reason: 'overdue', daysSinceBackup: 7 });

    const twelveDaysAgo = now - 12 * DAY_MS;
    expect(
      shouldRemindBackup({
        questionCount: 0,
        attemptCount: 0,
        wrongCount: 3,
        lastBackupAt: twelveDaysAgo,
        now,
      }),
    ).toEqual({ remind: true, reason: 'overdue', daysSinceBackup: 12 });
  });

  it('系统时钟回拨（now < lastBackupAt）时按 0 天处理，不误提醒', () => {
    expect(
      shouldRemindBackup({
        questionCount: 20,
        attemptCount: 3,
        wrongCount: 1,
        lastBackupAt: now + DAY_MS,
        now,
      }),
    ).toEqual({ remind: false, reason: 'recent', daysSinceBackup: 0 });
  });
});
