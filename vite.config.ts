import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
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
  plugins: [react(), tailwindcss(), seedAssets()],
  resolve: {
    alias: {
      '@': path.resolve(rootDir, 'src'),
      '@shared': path.resolve(rootDir, 'shared'),
    },
  },
  server: {
    port: 5173,
    host: true,
  },
  build: {
    target: 'es2022',
    sourcemap: true,
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/**/*.test.{ts,tsx}'],
    css: false,
    restoreMocks: true,
  },
});
