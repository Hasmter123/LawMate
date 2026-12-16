/**
 * 内置题库隐藏列表管理（存放在 localStorage）。
 *
 * 由于内置题库 JSON 随 APK 静态打包在 dist/seed 下，运行时无法物理删除 APK 内文件；
 * 用户点「删除内置题库」时将其记入此列表（可选同步级联删除已导入本地的对应题库），
 * 并支持随时一键恢复。
 */
export const HIDDEN_BUILTIN_BANKS_KEY = 'lawmate.hiddenBuiltInBanks';

export function getHiddenBuiltInFiles(): string[] {
  try {
    const raw = localStorage.getItem(HIDDEN_BUILTIN_BANKS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is string => typeof x === 'string' && x.length > 0);
  } catch {
    return [];
  }
}

export function hideBuiltInFile(file: string): string[] {
  const current = getHiddenBuiltInFiles();
  if (current.includes(file)) return current;
  const next = [...current, file];
  localStorage.setItem(HIDDEN_BUILTIN_BANKS_KEY, JSON.stringify(next));
  return next;
}

export function restoreAllBuiltInFiles(): string[] {
  localStorage.removeItem(HIDDEN_BUILTIN_BANKS_KEY);
  return [];
}
