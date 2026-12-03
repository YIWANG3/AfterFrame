// usage: node share.cjs <out dir>: the share images, the film's first moment in each language,
// og-en.png and og-zh.png, 1200 × 630 (saved as JPEG, quality 88, they are docs/assets/film/og-*.jpg).
const { chromium } = require('../../../apps/desktop/node_modules/playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '../..');
const T = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff': 'font/woff', '.woff2': 'font/woff2' };
const srv = http.createServer((q, r) => { const f = path.join(root, decodeURIComponent(q.url.split('?')[0])); fs.readFile(f, (e, b) => { if (e) { r.writeHead(404); r.end(); return; } r.writeHead(200, { 'content-type': T[path.extname(f)] || 'application/octet-stream' }); r.end(b); }); }).listen(0, '127.0.0.1');
(async () => {
  const out = process.argv[2], b = await chromium.launch({ channel: 'chrome' });
  fs.mkdirSync(out, { recursive: true });
  for (const [page, name] of [['index.html', 'en'], ['workspace-zh.html', 'zh']]) {
    const p = await b.newPage({ viewport: { width: 1360, height: 714 }, deviceScaleFactor: 1200 / 1360, colorScheme: 'dark' });
    await p.goto(`http://127.0.0.1:${srv.address().port}/${page}?at=0`);
    await p.waitForTimeout(2500);
    await p.addStyleTag({ content: 'header.film-bar, .film-head .actions, .film-scrim { display: none !important }' });
    await p.waitForTimeout(300);
    await p.screenshot({ path: path.join(out, `og-${name}.png`) });
  }
  await b.close(); srv.closeAllConnections(); srv.close();
})();
