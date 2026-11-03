/** 浏览器存储配额与持久化状态。IndexedDB 在存储压力下可能被清理，必须主动申请持久化。 */
export interface StorageStatus {
  supported: boolean;
  persisted: boolean;
  usageBytes: number;
  quotaBytes: number;
}

/**
 * 请求持久化存储（避免浏览器在空间紧张时清空 IndexedDB）。
 * 必须在用户交互后调用，部分浏览器会直接拒绝无交互的请求。
 */
export async function requestPersistentStorage(): Promise<StorageStatus> {
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) {
    return { supported: false, persisted: false, usageBytes: 0, quotaBytes: 0 };
  }

  const estimate = await navigator.storage.estimate();
  let persisted = false;
  if (navigator.storage.persist) {
    persisted = await navigator.storage.persist();
  }
  return {
    supported: true,
    persisted,
    usageBytes: estimate.usage ?? 0,
    quotaBytes: estimate.quota ?? 0,
  };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** i;
  return `${value >= 10 || i === 0 ? Math.round(value) : value.toFixed(1)} ${units[i]}`;
}
