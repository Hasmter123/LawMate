/**
 * 导入弹层的上下文（与组件分开放：同一文件既导出组件又导出 hook 会破坏 Fast Refresh）。
 */
import { createContext, useContext } from 'react';

export const OpenImportContext = createContext<() => void>(() => {});

/** 拿到"打开导入弹层"的函数；没有 ImportLauncher 的地方调用是空操作。 */
export function useOpenImport(): () => void {
  return useContext(OpenImportContext);
}
