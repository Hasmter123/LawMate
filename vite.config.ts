import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig, type Plugin } from 'vitest/config';

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const seedDir = path.resolve(rootDir, 'seed');

/**
 * 递归复制目录。
 *
 * 为什么不用 fs.cpSync：在这台机器（H: 盘 + 中文路径 + Node 22）上，
 * cpSync(目录, {recursive:true}) 会让进程直接静默退出——不抛错、不打日志、dist 里也没有产物。
 * 单文件 copyFileSync 正常，所以这里自己走一遍目录。
 */
function copyDir(from: string, to: string): number {
  fs.mkdirSync(to, { recursive: true });
  let count = 0;
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name);
    const dest = path.join(to, entry.name);
    if (entry.isDirectory()) {
      count += copyDir(src, dest);
    } else {
      fs.copyFileSync(src, dest);
      count += 1;
    }
  }
  return count;
}

/**
 * 把 seed/ 目录作为静态资源暴露出去。
 *
 * 为什么需要：手机上没办法选中电脑 H: 盘里的 JSON 文件（Android 文件选择器只认手机本地
 * 与云盘），所以"导入题库"必须能通过网络取。dev 下用中间件直接读 seed 目录，
 * build 时整目录拷进 dist/seed —— 避免把同一份题库复制成 public/ 下的第二份真相。
 */
function seedAssets(): Plugin {
  return {
    name: 'lawmate-seed-assets',
    configureServer(server) {
      server.middlewares.use('/seed', (req, res, next) => {
        const rel = decodeURIComponent((req.url ?? '').split('?')[0] ?? '/');
        const filePath = path.resolve(seedDir, `.${rel}`);
        // 目录穿越防护：解析后必须仍在 seed 目录内
        if (!filePath.startsWith(seedDir)) {
          res.statusCode = 403;
          res.end('forbidden');
          return;
        }
        fs.readFile(filePath, (err, data) => {
          if (err) {
            next();
            return;
          }
          res.setHeader(
            'Content-Type',
            filePath.endsWith('.json')
              ? 'application/json; charset=utf-8'
              : 'text/plain; charset=utf-8',
          );
          res.end(data);
        });
      });
    },
    closeBundle() {
      if (!fs.existsSync(seedDir)) return;
      try {
        const n = copyDir(seedDir, path.resolve(rootDir, 'dist', 'seed'));
        console.log(`[seed] 已复制 ${n} 个文件到 dist/seed`);
      } catch (error) {
        // 复制失败不该拖垮构建，但必须让人看见
        console.warn('[seed] 复制种子题库失败：', error);
      }
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    seedAssets(),
    VitePWA({
      // 更新策略：新版本进入 waiting 状态，由 <UpdatePrompt> 提示用户点一下刷新。
      // 不用 autoUpdate——它会让新 SW 立刻接管，但页面里跑的还是旧 JS，用户看到的仍是旧界面。
      registerType: 'prompt',
      includeAssets: ['icons/icon.svg', 'icons/apple-touch-icon.png'],
      manifest: {
        name: '法研 · 法学学习',
        short_name: '法研',
        description: '个人法学学习系统：题库、知识点、错题、间隔重复',
        lang: 'zh-CN',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#faf8f4',
        theme_color: '#7b2427',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // 应用壳预缓存：JS/CSS/HTML/图标，断网也能打开
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        navigateFallback: '/index.html',
        // 单页路由（/bank、/review…）都回落到 index.html，但不能劫持 /seed 的资源请求
        navigateFallbackDenylist: [/^\/seed\//],
        runtimeCaching: [
          {
            // 内置题库 JSON：在线取最新，断网用缓存（导入过一次就够用）
            urlPattern: ({ url }: { url: URL }) => url.pathname.startsWith('/seed/'),
            handler: 'NetworkFirst',
            options: {
              cacheName: 'seed-json',
              networkTimeoutSeconds: 3,
              expiration: { maxEntries: 40, maxAgeSeconds: 60 * 60 * 24 * 30 },
            },
          },
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(rootDir, 'src'),
      '@shared': path.resolve(rootDir, 'shared'),
    },
  },
  server: {
    port: 5173,
    host: true,
    // 允许通过隧道域名与 Tailscale MagicDNS 名称访问（Vite 6 默认拦截未声明的 Host；
    // 直接用 IP 访问不受限制，用主机名访问必须在这里列出）
    allowedHosts: ['.trycloudflare.com', 'lawmate', 'lawmate.tail0cad91.ts.net'],
  },
  build: {
    target: 'es2022',
    sourcemap: true,
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
          'vendor-data': ['dexie', 'dexie-react-hooks', 'zod'],
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/**/*.test.{ts,tsx}'],
    css: false,
    restoreMocks: true,
  },
});
