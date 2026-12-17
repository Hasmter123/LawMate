/**
 * LawMate（法研）PC 桌面端本地静态服务（零依赖，仅监听 127.0.0.1:41735）。
 * 固定本机 Origin 确保桌面端 IndexedDB 长期持久化且不与开发端口冲突。
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '..', 'dist');
const HOST = '127.0.0.1';
const PORT = 41735;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.map': 'application/json; charset=utf-8',
};

function sendFile(res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME[ext] || 'application/octet-stream';
  const noCache = ext === '.html' || filePath.includes(`${path.sep}seed${path.sep}`);
  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': noCache ? 'no-cache' : 'public, max-age=31536000, immutable',
  });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  if (urlPath === '/__health') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
    return;
  }

  const safePath = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, '');
  let target = path.join(DIST_DIR, safePath === '/' || safePath === '\\' ? 'index.html' : safePath);

  if (fs.existsSync(target) && fs.statSync(target).isFile()) {
    sendFile(res, target);
    return;
  }

  // SPA 前端路由回退至 index.html
  const indexHtml = path.join(DIST_DIR, 'index.html');
  if (fs.existsSync(indexHtml)) {
    sendFile(res, indexHtml);
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('LawMate dist/index.html not found. Please run npm run build.');
});

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    // 已有桌面服务在运行，静默退出即可
    process.exit(0);
  }
  console.error(err);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  // Ready
});
