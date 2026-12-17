/**
 * 刷题入口「题库范围筛选器」状态持久化与跨组件同步。
 *
 * 供三处共享同一份事实：
 * 1. PracticeHub：读取/修改用户的刷题范围与「仅练未刷新题」叠加开关；
 * 2. ImportPanel：导入新题库成功后自动切换到「最近导入」，方便刚录入即开练；
 * 3. QuestionBankManager：级联删除题库后立即清理失效的 selectedBankIds 并回退，避免列表卡死或报错。
 */

export type PracticeBankScope = 'latest' | 'selected' | 'all';

export interface PracticeScopePrefs {
  scope: PracticeBankScope;
  selectedBankIds: string[];
  unattemptedOnly: boolean;
}

export const PRACTICE_SCOPE_STORAGE_KEY = 'lawmate.practiceScope.v1';
const PRACTICE_SCOPE_EVENT = 'lawmate:practice-scope-changed';

export const DEFAULT_PRACTICE_SCOPE: PracticeScopePrefs = {
  scope: 'latest',
  selectedBankIds: [],
  unattemptedOnly: false,
};

function isValidScope(value: unknown): value is PracticeBankScope {
  return value === 'latest' || value === 'selected' || value === 'all';
}

function normalizePrefs(raw: unknown): PracticeScopePrefs {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_PRACTICE_SCOPE, selectedBankIds: [] };
  }
  const obj = raw as Record<string, unknown>;
  const scope = isValidScope(obj.scope) ? obj.scope : 'latest';
  const selectedBankIds = Array.isArray(obj.selectedBankIds)
    ? [...new Set(obj.selectedBankIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0))]
    : [];
  const unattemptedOnly = Boolean(obj.unattemptedOnly);
  return { scope, selectedBankIds, unattemptedOnly };
}

export function loadPracticeScope(): PracticeScopePrefs {
  try {
    const raw = window.localStorage.getItem(PRACTICE_SCOPE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PRACTICE_SCOPE, selectedBankIds: [] };
    return normalizePrefs(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_PRACTICE_SCOPE, selectedBankIds: [] };
  }
}

export function savePracticeScope(next: PracticeScopePrefs): PracticeScopePrefs {
  const normalized = normalizePrefs(next);
  try {
    window.localStorage.setItem(PRACTICE_SCOPE_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // 隐私模式或存储受限时降级为内存态
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<PracticeScopePrefs>(PRACTICE_SCOPE_EVENT, { detail: normalized }));
  }
  return normalized;
}

/** 导入新题库成功后调用：将刷题范围自动锁定到「最近导入」。 */
export function focusPracticeScopeOnLatest(): PracticeScopePrefs {
  const current = loadPracticeScope();
  return savePracticeScope({
    ...current,
    scope: 'latest',
  });
}

/**
 * 清理已删除或不存在的题库 ID；若当前处于「指定题库」且选中列表被删空，
 * 自动回退到「最近导入」（有剩余题库时）或「全部本地题库」（无剩余题库时）。
 */
export function reconcilePracticeScope(
  availableBankIds: readonly string[],
  deletedBankId?: string,
): PracticeScopePrefs {
  const current = loadPracticeScope();
  const validSet = new Set(availableBankIds);
  if (deletedBankId) validSet.delete(deletedBankId);

  const nextSelected = current.selectedBankIds.filter((id) => validSet.has(id));
  let nextScope: PracticeBankScope = current.scope;
  if (nextScope === 'selected' && nextSelected.length === 0) {
    nextScope = validSet.size > 0 ? 'latest' : 'all';
  }

  const changed =
    nextScope !== current.scope ||
    nextSelected.length !== current.selectedBankIds.length ||
    nextSelected.some((id, idx) => id !== current.selectedBankIds[idx]);

  if (!changed) return current;
  return savePracticeScope({
    ...current,
    scope: nextScope,
    selectedBankIds: nextSelected,
  });
}

export function subscribePracticeScope(listener: (prefs: PracticeScopePrefs) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onCustom = (e: Event) => {
    const custom = e as CustomEvent<PracticeScopePrefs>;
    listener(custom.detail ? normalizePrefs(custom.detail) : loadPracticeScope());
  };
  const onStorage = (e: StorageEvent) => {
    if (e.key === PRACTICE_SCOPE_STORAGE_KEY) {
      listener(loadPracticeScope());
    }
  };
  window.addEventListener(PRACTICE_SCOPE_EVENT, onCustom);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(PRACTICE_SCOPE_EVENT, onCustom);
    window.removeEventListener('storage', onStorage);
  };
}
