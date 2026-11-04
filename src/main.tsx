import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';

import App from '@/App';
import { openDb } from '@/db/db';
import { ensureDefaultSettings } from '@/db/repos/settings';

import '@/styles/index.css';

// PWA：注册 Service Worker（构建产物才有实际内容；开发模式下由插件提供空实现）
registerSW({
  immediate: true,
  onOfflineReady() {
    console.info('[pwa] 离线缓存已就绪');
  },
});

/**
 * 启动流程：先开库、写入默认设置，再渲染。
 * 失败时**不渲染半个应用**——直接展示错误，避免用户在"看似正常但存不进数据"的界面里白做一遍题。
 */
async function bootstrap(): Promise<void> {
  const container = document.getElementById('root');
  if (!container) throw new Error('找不到 #root 容器');

  try {
    await openDb();
    await ensureDefaultSettings();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    container.innerHTML = `
      <div style="max-width:560px;margin:15vh auto;padding:0 20px;font-family:system-ui,sans-serif;line-height:1.7">
        <h1 style="font-size:18px;margin:0 0 8px">LawMate 无法启动</h1>
        <p style="color:#a33a34;margin:0 0 12px">本地数据库打开失败：${message.replace(/[<>&]/g, '')}</p>
        <p style="color:#6d6b66;font-size:13px;margin:0">
          常见原因：浏览器处于隐私模式、存储被禁用，或站点数据被清理。
          请改用普通窗口访问，或在浏览器设置中允许本站保存数据后刷新。
        </p>
      </div>`;
    return;
  }

  createRoot(container).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void bootstrap();
