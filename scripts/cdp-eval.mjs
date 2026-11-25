// 通过 CDP 在真机 WebView 里执行一段 JS 并打印结果
// 用法: node scripts/cdp-eval.mjs 9223 "表达式"
const [, , port = '9223', expr = '1+1'] = process.argv;

const targets = await (await fetch(`http://localhost:${port}/json`)).json();
const page = targets.find((t) => t.type === 'page');
if (!page) {
  console.error('没有 page target');
  process.exit(1);
}

const ws = new WebSocket(page.webSocketDebuggerUrl);
const done = new Promise((resolve, reject) => {
  ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: expr, returnByValue: true, awaitPromise: true } }));
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id !== 1) return;
    if (msg.result?.exceptionDetails) reject(new Error(JSON.stringify(msg.result.exceptionDetails)));
    else resolve(msg.result?.result?.value);
  };
  ws.onerror = (e) => reject(e);
  setTimeout(() => reject(new Error('timeout')), 15000);
});

try {
  console.log(JSON.stringify(await done, null, 1));
} finally {
  ws.close();
}
