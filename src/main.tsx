import { Capacitor } from '@capacitor/core';
import { StatusBar, Style } from '@capacitor/status-bar';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import App from '@/App';
import { UpdatePrompt } from '@/components/UpdatePrompt';
import { openDb } from '@/db/db';
import { ensureDefaultSettings, getSettings } from '@/db/repos/settings';
import { applySurfaceMode, applyTheme, getSurfaceMode, watchSystemTheme } from '@/lib/theme';

import '@/styles/index.css';

// PWA 的注册放在 <UpdatePrompt> 里（useRegisterSW），那边能拿到"有新版本"的状态。
// 注意：这个文件里不要再单独调用 registerSW，否则会注册两次。

/**
 * 原生壳里的状态栏处理。
 *
 * 安全区（让出状态栏那 42px）由 CSS 的 env(safe-area-inset-top) 负责：
 * targetSdk 35+ 起 Android 强制 edge-to-edge，StatusBar.setOverlaysWebView(false) 已不起作用，
 * 这一点在真机上量过（env 顶 = 42px，header 顶 = 0）。
 *
 * 这里只管状态栏图标明暗：白底配深图标，深色主题配浅图标，否则图标会糊在底色里。
 */
async function setupNativeShell(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  const dark = window.matchMedia('(prefers-color-scheme: dark)');
  const applyStyle = async (): Promise<void> => {
    try {
      await StatusBar.setStyle({ style: dark.matches ? Style.Dark : Style.Light });
    } catch {
      /* 插件不可用时不影响启动，最坏情况是图标对比度差一点 */
    }
  };
  await applyStyle();
  dark.addEventListener('change', applyStyle);
}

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
    /*
     * 申请持久化存储：iOS 在空间紧张时会清掉「非持久」站点的 Web 数据，
     * IndexedDB 里的题库与错题会一起没。Safari 可能直接拒绝（返回 false），
     * 这里只记录结果，不阻断启动——用户点「立即备份」才是真正的兜底。
     */
    void navigator.storage
      ?.persist?.()
      .then((granted) => {
        if (!granted) console.info('[storage] 持久化存储未授予，建议定期导出备份');
      })
      .catch(() => undefined);
    await setupNativeShell();
    // 主题与界面质感在渲染前落地，避免"先白后黑"或材质闪烁
    const settings = await getSettings();
    applyTheme(settings.theme);
    applySurfaceMode(getSurfaceMode(), false);
    watchSystemTheme(() => {
      void getSettings().then((s) => applyTheme(s.theme));
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    container.innerHTML = `
      <div style="max-width:560px;margin:15vh auto;padding:0 20px;font-family:system-ui,sans-serif;line-height:1.7">
        <h1 style="font-size:18px;margin:0 0 8px">法研 无法启动</h1>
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
      <UpdatePrompt />
    </StrictMode>,
  );
}

void bootstrap();
