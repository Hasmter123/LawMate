/**
 * 导入入口的上下文。
 *
 * 为什么做成上下文而不是每个页面自带一份：导入面板只有一份逻辑（选文件 → 预检 → 写库），
 * 但入口散在三处（顶栏按钮、今日空状态、刷题空状态）。放在上下文里，
 * 三处共用同一个弹层与同一份状态，不会出现"点了没反应"或两个面板同时打开。
 */
import { useEffect, useState, type ReactNode } from 'react';

import { Sheet } from '@/components/kit';
import { ImportPanel } from '@/components/import/ImportPanel';
import { OpenImportContext } from '@/components/import/importContext';

export function ImportLauncher({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  return (
    <OpenImportContext.Provider value={() => setOpen(true)}>
      {children}

      <Sheet open={open} onClose={() => setOpen(false)} title="导入 JSON 题库">
        <ImportPanel
          onImported={(summary) => {
            setOpen(false);
            setToast(summary);
          }}
        />
      </Sheet>

      {toast ? (
        <p className="lm-toast" role="status">
          {toast}
        </p>
      ) : null}
    </OpenImportContext.Provider>
  );
}
