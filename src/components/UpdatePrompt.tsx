/**
 * 新版本提示条。
 *
 * 为什么需要它：PWA 的 Service Worker 会先拿旧缓存把页面打开，新版本在后台装好，
 * 用户往往要"关掉再开一次"才看到新界面——前一轮改 UI 时就是这样，用户以为没改。
 * 这里主动告诉用户"已就绪"，点一下就切换，不用猜开几次。
 */
import { Capacitor } from '@capacitor/core';
import { useEffect, useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';

/**
 * 原生壳里必须做的两件清理：
 *
 * 1. **不注册 Service Worker。** 资源就在 APK 里，不需要 SW 做离线缓存；
 *    更麻烦的是 SW 会把上一版资源留在缓存里——装了新包、打开还是旧界面。
 *    真机上实测过：新包把顶栏从 64.8px 改成 44px，装上后量出来仍是 64.8。
 * 2. **注销历史遗留的 SW 与缓存。** 之前装过的包注册过 SW，升级后不清掉就一直吃旧缓存。
 */
function NativeShellCleanup() {
  useEffect(() => {
    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker.getRegistrations().then((regs) => {
        for (const reg of regs) void reg.unregister();
      });
    }
    if ('caches' in window) {
      void caches.keys().then((keys) => Promise.all(keys.map((key) => caches.delete(key))));
    }
  }, []);
  return null;
}

function PwaUpdatePrompt() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    immediate: true,
    onRegisteredSW(_swUrl, registration) {
      // 页面长期开着时，每半小时主动问一次是否有新版本
      if (!registration) return;
      setInterval(() => void registration.update(), 30 * 60 * 1000);
    },
  });

  if (!needRefresh) return null;

  /**
   * 应用更新。
   * 注意一个坑：如果当前页面还没被 Service Worker 接管（首次访问、或刚清过缓存），
   * controllerchange 不会触发，框架内部那次 reload 就永远不会发生——用户点了按钮像没反应。
   * 因此这里补一条兜底：没被接管就直接刷新，被接管了则等 2 秒仍没跳转也强制刷新。
   */
  function applyUpdate() {
    if (!navigator.serviceWorker.controller) {
      window.location.reload();
      return;
    }
    void updateServiceWorker(true);
    window.setTimeout(() => window.location.reload(), 2000);
  }

  return (
    <div className="fixed inset-x-0 bottom-16 z-20 mx-auto flex max-w-md items-center gap-3 rounded-xl border border-accent/40 bg-surface px-3 py-2.5 shadow-lg md:bottom-6">
      <p className="min-w-0 flex-1 text-xs leading-relaxed">
        新版本已就绪
        <span className="ml-1 text-muted">刷新后生效</span>
      </p>
      <button
        type="button"
        onClick={applyUpdate}
        className="rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-on-accent"
      >
        立即更新
      </button>
      <button
        type="button"
        onClick={() => setNeedRefresh(false)}
        className="text-xs text-muted hover:text-ink"
      >
        稍后
      </button>
    </div>
  );
}

export function UpdatePrompt() {
  // 平台在一次会话里不会变；拆成两个组件是为了不违反 hooks 规则
  const [isNative] = useState(() => Capacitor.isNativePlatform());
  if (isNative) return <NativeShellCleanup />;
  return <PwaUpdatePrompt />;
}


