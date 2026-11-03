/**
 * 设置的读写。所有写操作走 writeAtomically，失败不改动现有值。
 * 读取时用 zod 兜底：老版本库里的设置缺字段时自动补默认值，不让 UI 拿到 undefined。
 */
import { SETTINGS_KEY } from '@shared/constants';

import { db, writeAtomically } from '@/db/db';
import { appSettingsSchema, type AppSettings } from '@/schemas';

const APP_KEY = SETTINGS_KEY.app;

export async function getSettings(): Promise<AppSettings> {
  const row = await db.settings.get(APP_KEY);
  const parsed = appSettingsSchema.safeParse(row?.value ?? {});
  if (parsed.success) return parsed.data;

  // 数据损坏时回退到默认值，并保留原始值以便排查（不静默丢弃）。
  console.warn('[settings] 设置数据不合法，已回退默认值', parsed.error.issues);
  return appSettingsSchema.parse({});
}

export async function updateSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
  const current = await getSettings();
  const next = appSettingsSchema.parse({ ...current, ...patch });
  await writeAtomically(['settings'], async () => {
    await db.settings.put({ key: APP_KEY, value: next, updatedAt: Date.now() });
  });
  return next;
}

/** 首次启动或设置缺失时写入默认值；已存在则不动。 */
export async function ensureDefaultSettings(): Promise<AppSettings> {
  const row = await db.settings.get(APP_KEY);
  if (row) return getSettings();
  const defaults = appSettingsSchema.parse({});
  await writeAtomically(['settings'], async () => {
    await db.settings.put({ key: APP_KEY, value: defaults, updatedAt: Date.now() });
  });
  return defaults;
}
