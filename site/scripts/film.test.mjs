// The home pages (the scroll film): what the two pages hold, the film's own
// arithmetic, and the film in a browser. Run from the repository root, with
// apps/desktop's dependencies installed:
//   node --test site/scripts/film.test.mjs
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { access, readFile, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { END, layout, state } from '../film.js';

const site = new URL('../', import.meta.url);
const require = createRequire(new URL('../../apps/desktop/package.json', import.meta.url));
const sharp = require('sharp');
const read = (name) => readFile(new URL(name, site), 'utf8');
const PAGES = [['index.html', 'en', 'og-en.jpg'], ['workspace-zh.html', 'zh-CN', 'og-zh.jpg']];
const captions = (html) => [...html.matchAll(/<li><p>(.*?)<\/p><\/li>/g)].map(([, line]) => line);

for (const [file, lang, share] of PAGES) {
  test(`${file}: every picture and font it uses is there`, async () => {
    const html = await read(file);
    const used = [...html.matchAll(/(?:src|href|srcset)="(assets\/[^"?]+)/g), ...(await read('film.css')).matchAll(/url\("(assets\/[^"?]+)/g)].map(([, path]) => path);
    assert.ok(used.length > 100);
    for (const path of new Set(used)) await access(new URL(`../../docs/${path}`, import.meta.url));
  });

  test(`${file}: the plain page's picture says what it is, the stage is decoration`, async () => {
    const html = await read(file);
    const [still] = html.match(/<img class="film-still"[^>]*>/);
    const size = await sharp(fileURLToPath(new URL('../../docs/assets/film/05.webp', import.meta.url))).metadata();
    assert.match(still, /alt="[^"]+"/);
    assert.equal(Number(still.match(/width="(\d+)"/)[1]), size.width);
    assert.equal(Number(still.match(/height="(\d+)"/)[1]), size.height);
    for (const [img] of html.matchAll(/<img\b[^>]*>/g)) if (img !== still) assert.match(img, /alt=""/, img);
  });

  test(`${file}: found, shared and translated`, async () => {
    const html = await read(file);
    assert.match(html, new RegExp(`<html lang="${lang}">`));
    assert.doesNotMatch(html, /noindex/);
    for (const part of ['<title>', 'name="description"', 'rel="canonical"', 'hreflang="en"', 'hreflang="zh-CN"', 'property="og:title"', 'name="twitter:card"']) assert.ok(html.includes(part), part);
    assert.ok(html.includes(`https://yiwang3.github.io/AfterFrame/assets/film/${share}`));
    const path = fileURLToPath(new URL(`../../docs/assets/film/${share}`, import.meta.url));
    const { width, height } = await sharp(path).metadata();
    assert.deepEqual([width, height], [1200, 630]);
    assert.ok((await stat(path)).size < 200 * 1024);
  });
}

test('both pages are the same film', async () => {
  const [en, zh] = await Promise.all(PAGES.map(([file]) => read(file)));
  // The stage without its words; a tag's other spelling says its language.
  const bones = (html) => [...html.slice(html.indexOf('<main')).matchAll(/<(\/?[a-z0-9]+)([^>]*)>/g)]
    .map(([, name, rest]) => `${name} ${rest.match(/class="([^"]*)"/)?.[1] ?? ''} ${rest.match(/(?:data-)?src="([^"]*)"/)?.[1] ?? ''}`);
  assert.deepEqual(bones(en), bones(zh));
  assert.equal(captions(en).length, 19);
  assert.equal(captions(zh).length, 19);
  for (const line of captions(en)) assert.match(line, /^[A-Z][^.]*<b>[^.]+<\/b>$/, line);
});

// The files of the site's serif, each with the characters theme.css says it has.
const serif = async () => new Map([...(await read('theme.css')).matchAll(/font-family: "AfterFrame Serif"; src: url\("assets\/film\/([^"]+)"\).*?unicode-range: ([^;]+);/g)].map(([, file, list]) => [file, new Set(list.split(', ').flatMap((run) => { const [a, b = a] = run.slice(2).split('-').map((hex) => parseInt(hex, 16)); return Array.from({ length: b - a + 1 }, (_, i) => String.fromCodePoint(a + i)); }))]));
const FONTS = 'run site/scripts/film/fonts.py';

test('the home page takes the small Chinese file only: it has every character of the titles and captions', async () => {
  const has = await serif(), home = new Set(['title-latin.woff', 'signs.woff', 'title-zh.woff'].flatMap((file) => [...has.get(file)]));
  for (const [file] of PAGES) {
    const html = await read(file), titles = [...html.matchAll(/<h[12]>(.*?)<\/h[12]>/g)].map(([, line]) => line);
    assert.equal(titles.length, 2);
    // The bar over the film, its first words and its last are in the same face.
    const rest = [/<header.*?<\/header>/s, /<div class="film-head">.*?<div class="film-scrim">/s, /<p class="film-note">.*?<\/p>/s, /<div class="film-end">.*?<\/p>/s].map((part) => { const [found] = html.match(part) ?? []; assert.ok(found, `${file}: ${part}`); return found.replace(/<script.*?<\/script>/gs, ''); });
    const missing = [...new Set([...titles, ...captions(html), ...rest].join('').replace(/<[^>]+>|\s/g, ''))].filter((c) => !home.has(c));
    assert.deepEqual(missing, [], `${file}: ${FONTS}`);
  }
});

test('every page is set in the serif: no Chinese character is left to the system', async () => {
  const has = new Set([...(await serif()).values()].flatMap((chars) => [...chars]));
  for (const file of ['download-zh.html', 'guide-zh.html', 'privacy-zh.html']) {
    const words = (await read(file)).replace(/^.*?<body[^>]*>/s, '').replace(/<(script|svg|pre)\b.*?<\/\1>/gs, '').replace(/<[^>]+>/g, '');
    const missing = [...new Set(words)].filter((c) => c >= '\u2e80' && !has.has(c));
    assert.deepEqual(missing, [], `${file}: ${FONTS}`);
  }
});

test('both pages ask for the same film.js and film.css', async () => {
  const tags = (await Promise.all(PAGES.map(([file]) => read(file)))).map((html) => [...html.matchAll(/film\.(?:css|js)\?v=([^"]+)/g)].map(([, v]) => v));
  assert.equal(tags[0].length, 3);
  assert.equal(new Set(tags.flat()).size, 1);
});

test('with less motion, every caption has a still of its own', async () => {
  const js = await read('film.js');
  const caps = JSON.parse(js.match(/const CAPS = (.*);/)[1].replace(/(?<!\d)\./g, '0.'));
  const rests = JSON.parse(js.match(/const RESTS = (.*);/)[1].replace('END', END));
  for (const [a, b] of caps) assert.ok(rests.some((r) => r > a && r < b), `${a} to ${b}`);
});

test('every page has the same bar, with itself marked', async () => {
  for (const zh of [false, true]) {
    const names = ['index', 'guide', 'privacy', 'download'].map((name) => (name === 'index' && zh ? 'workspace-zh' : `${name}${zh ? '-zh' : ''}`));
    const bars = await Promise.all(names.map(async (name) => {
      const html = await read(`${name}.html`);
      const [bar] = html.match(/<header class="site-bar">[\s\S]*?<\/header>/);
      const current = [...bar.matchAll(/href="([^"]*)" aria-current="page"/g)].map(([, href]) => href);
      assert.deepEqual(current, name.startsWith('guide') || name.startsWith('privacy') ? [`${name}.html`] : name.startsWith('download') ? ['#builds'] : []);
      return [...bar.matchAll(/<a[^>]*?(?:class="([^"]*)")?[^>]*>(.*?)<\/a>/g)].map(([, , words]) => words);
    }));
    for (const bar of bars) assert.deepEqual(bar, bars[0]);
    assert.equal(bars[0].length, 7);
  }
});

test('the English page is in English', async () => {
  const html = (await read('index.html')).replace(/<(em|span)[^>]*lang="zh-CN"[^>]*>.*?<\/\1>/g, '').replaceAll('"中文"', '');
  assert.doesNotMatch(html, /[　-〿㐀-鿿＀-￯]/);
});

test('every moment can be drawn, at every size', () => {
  for (const [W, H] of [[1440, 900], [1920, 1080], [768, 1024], [390, 844], [844, 390]]) {
    const L = layout(W, H);
    for (let U = 0; U <= END; U += .05) {
      const S = state(U, L);
      const check = (value, path) => {
        if (typeof value === 'number') assert.ok(Number.isFinite(value), `${path} at ${U.toFixed(2)}, ${W} × ${H}`);
        else if (value && typeof value === 'object') for (const key in value) check(value[key], `${path}.${key}`);
      };
      check(S, 'state');
    }
    assert.deepEqual(state(7.3, L), state(7.3, L));
  }
});

test('it opens on one photo, which ends as one of all of them', () => {
  for (const [W, H] of [[1440, 900], [2560, 1080], [768, 1024], [390, 844], [844, 390]]) {
    const L = layout(W, H, { lvh: H + 60 }), size = `${W} × ${H}`, { first } = state(0, L).open;
    assert.deepEqual([first.x, first.y, first.w, first.h, first.rad].map(Math.round), [0, 0, W, H + 60, 0], size);
    for (let U = 0; U < 1.28; U += .02) {
      const { spare } = state(U, L).open;
      if (U > 1.02) assert.equal(spare.length, 0, `${U.toFixed(2)}, ${size}`);
    }
    // There are only so many: the same one twice is a good way off.
    for (const a of L.spare) for (const b of L.spare) if (a !== b && a.id === b.id) assert.ok(Math.hypot(a.col - b.col, a.row - b.row) >= 5, `${a.id} at ${a.col}, ${a.row} and ${b.col}, ${b.row}, ${size}`);
    // Each is in its place when the window's own photos take over.
    const { open, cam, slots } = state(1.28, L);
    for (const [id, q] of Object.entries(open.photos)) {
      const t = slots[id], at = [cam.ax + (t.x - cam.cx) * cam.s, cam.ay + (t.y - cam.cy) * cam.s, 151.25 * cam.s, 113.44 * cam.s];
      [q.x, q.y, q.w, q.h].forEach((v, i) => assert.ok(Math.abs(v - at[i]) < .5, `${id}, ${size}`));
    }
    assert.equal(state(1.36, L).open, null);
  }
});

// ── in a browser ──
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff': 'font/woff', '.woff2': 'font/woff2' };
let chromium;
try { ({ chromium } = require('@playwright/test')); } catch { /* not installed: the tests below are skipped */ }

async function inBrowser(options, run) {
  const server = createServer(async (request, response) => {
    const path = decodeURIComponent(request.url.split('?')[0]).slice(1);
    try {
      const body = await readFile(new URL(path, site));
      response.writeHead(200, { 'content-type': TYPES[extname(path)] || 'application/octet-stream' });
      response.end(body);
    } catch { response.writeHead(404); response.end(); }
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const browser = await chromium.launch({ channel: process.env.FILM_BROWSER });
  try {
    await run(await browser.newPage(options), `http://127.0.0.1:${server.address().port}`);
  } finally {
    await browser.close();
    server.closeAllConnections();
    server.close();
  }
}

// A moment opened by itself (?at=) is drawn once; one that is scrolled to is
// drawn over all that came before it, and nothing of that may be left behind.
test('index.html: scrolled to, a moment looks as it does opened by itself', { skip: !chromium }, async () => {
  const screen = { colorScheme: 'light', viewport: { width: 1440, height: 900 } };
  await inBrowser(screen, async (page, base) => {
    const look = (on) => on.evaluate(() => ({
      page: document.documentElement.className,
      bar: getComputedStyle(document.querySelector('.site-bar .brand')).color,
      // Whether a picture has loaded (is-ready) is not the scroll's doing.
      stage: [...document.querySelectorAll('.film-pin *')].map((el) => [...el.classList].filter((name) => !(name === 'is-ready' && el.matches('.film-flat--full'))).sort().join(' ')),
    }));
    const alone = await page.context().browser().newPage(screen), seen = new Map();
    await page.goto(`${base}/index.html`);
    await page.waitForSelector('.film-pin.is-set');
    // 16.45: the photos are held over the folder; .55, 17.4: let go.
    for (const U of [0, .55, 1.4, 6.95, 13, 16.45, 17.4, 23.46, END, 16.45, 15.55, .55, 0]) {
      if (!seen.has(U)) {
        await alone.goto(`${base}/index.html?at=${U}`);
        await alone.waitForSelector('.film-pin.is-set');
        seen.set(U, await look(alone));
      }
      await page.evaluate((u) => scrollTo(0, u * .9 * document.querySelector('.film-pin').offsetHeight), U);
      await page.waitForFunction((u) => Math.abs(document.querySelector('.film-pin').dataset.u - u) < .002, U);
      const now = await look(page), then = seen.get(U);
      assert.deepEqual({ page: now.page, bar: now.bar }, { page: then.page, bar: then.bar }, `the page at ${U}`);
      assert.deepEqual(now.stage.filter((name, i) => name !== then.stage[i]), [], `the stage at ${U}`);
    }
    // White over the first photo, and the theme's own ink after it.
    assert.match(seen.get(0).bar, /^rgba?\(255, 255, 255/);
    assert.doesNotMatch(seen.get(1.4).bar, /^rgba?\(255, 255, 255/);
  });
});

for (const [file] of PAGES) {
  test(`${file}: the captions follow the scroll, forwards and back`, { skip: !chromium }, async () => {
    const lines = captions(await read(file)).map((line) => line.replace(/<\/?b>/g, ''));
    await inBrowser({ viewport: { width: 1440, height: 900 } }, async (page, base) => {
      const problems = [];
      page.on('pageerror', (error) => problems.push(String(error)));
      page.on('console', (message) => { if (message.type() === 'error') problems.push(message.text()); });
      await page.goto(`${base}/${file}`);
      await page.waitForSelector('.film-pin.is-set');
      const shown = async (U, line) => {
        await page.evaluate((u) => scrollTo(0, u * .9 * document.querySelector('.film-pin').offsetHeight), U);
        await page.waitForFunction((text) => document.querySelector('.film-caps p.is-on .film-said')?.textContent === text, line);
      };
      for (const [U, n] of [[1.6, 0], [2.92, 1], [5.6, 3], [10.8, 6], [12.9, 8], [13.9, 9], [15.5, 10], [18.1, 12], [21.1, 14], [22.9, 15], [24.7, 16], [26.1, 17], [27.2, 18], [15.5, 10], [1.6, 0]]) await shown(U, lines[n]);
      await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
      await page.waitForFunction(() => getComputedStyle(document.querySelector('.film-end')).opacity === '1');
      assert.deepEqual(problems, []);
    });
  });

  test(`${file}: the first screen is the photo with white words on it, in either theme`, { skip: !chromium }, async () => {
    for (const colorScheme of ['dark', 'light']) await inBrowser({ colorScheme, viewport: { width: 1440, height: 900 } }, async (page, base) => {
      const look = () => page.evaluate(() => {
        const r = document.querySelector('.film-cover').getBoundingClientRect(), ink = (q) => getComputedStyle(document.querySelector(q)).color;
        const main = getComputedStyle(document.querySelector('.film-head .primary'));
        return { fills: r.left <= 0 && r.top <= 0 && r.right >= innerWidth && r.bottom >= innerHeight, seen: getComputedStyle(document.querySelector('.film-cover')).visibility, title: ink('.film-head h1'), bar: ink('.site-bar .download'), readable: main.color !== main.backgroundColor };
      });
      const right = { fills: true, seen: 'visible', title: 'rgb(255, 255, 255)', bar: 'rgba(255, 255, 255, 0.9)', readable: true };
      // Before the script has come, too.
      let go; const held = new Promise((done) => { go = done; });
      await page.route('**/film.js*', async (route) => { await held; await route.continue(); });
      await page.goto(`${base}/${file}`, { waitUntil: 'commit' });
      await page.waitForSelector('.film-head h1');
      await page.waitForFunction(() => document.styleSheets.length > 1);
      assert.deepEqual(await look(), right);
      go();
      await page.waitForSelector('.film-pin.is-set');
      assert.deepEqual(await look(), right);
    });
  });

  test(`${file}: the photos come together with WebGL and without`, { skip: !chromium }, async () => {
    for (const plain of [false, true]) await inBrowser({ viewport: { width: 1440, height: 900 } }, async (page, base) => {
      if (plain) await page.addInitScript(() => { const get = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (kind, ...rest) { return kind.startsWith('webgl') ? null : get.call(this, kind, ...rest); }; });
      const problems = [];
      page.on('pageerror', (error) => problems.push(String(error)));
      await page.goto(`${base}/${file}?at=.7`);
      const seen = (part) => page.evaluate((q) => [...document.querySelectorAll(q)].filter((el) => getComputedStyle(el).visibility === 'visible').length, part);
      if (plain) { await page.waitForLoadState('networkidle'); assert.equal(await seen('.film-hung'), 0); assert.equal(await seen('.film-ph'), 13); }
      else { await page.waitForFunction(() => getComputedStyle(document.querySelector('.film-hung')).visibility === 'visible'); assert.equal(await seen('.film-ph'), 0); }
      assert.deepEqual(problems, []);
    });
  });

  test(`${file}: a caption never runs into the links beside it, or past two lines`, { skip: !chromium }, async () => {
    await inBrowser({}, async (page, base) => {
      for (const [width, height] of [[1920, 1080], [1440, 900], [1300, 800], [1024, 700], [844, 390], [768, 1024], [390, 844], [360, 640]]) {
        await page.setViewportSize({ width, height });
        await page.goto(`${base}/${file}?at=1.5`);
        await page.waitForSelector('.film-pin.is-set');
        await page.evaluate(() => document.fonts.ready);
        const found = await page.evaluate(() => {
          const bar = [...document.querySelectorAll('.site-bar .brand, .site-bar nav a, .site-bar .language, .site-bar button, .site-bar .download')].map((el) => el.getBoundingClientRect()).filter((r) => r.width);
          return [...document.querySelectorAll('.film-line')].map((line) => {
            for (const el of line.querySelectorAll('span')) el.style.transform = 'none';
            const boxes = [...line.querySelectorAll('span')].map((el) => el.getBoundingClientRect());
            const r = { l: Math.min(...boxes.map((b) => b.left)), r: Math.max(...boxes.map((b) => b.right)), t: Math.min(...boxes.map((b) => b.top)), b: Math.max(...boxes.map((b) => b.bottom)) };
            return { text: line.textContent, lines: new Set(boxes.map((b) => Math.round(b.top))).size, out: r.l < 8 || r.r > innerWidth - 8, hit: bar.some((b) => b.left < r.r && b.right > r.l && b.top < r.b && b.bottom > r.t) };
          }).filter((line) => line.lines > 2 || line.out || line.hit);
        });
        assert.deepEqual(found, [], `${width} × ${height}`);
      }
    });
  });

  test(`${file}: every size has a way to the privacy page at the end`, { skip: !chromium }, async () => {
    await inBrowser({}, async (page, base) => {
      for (const [width, height] of [[1440, 900], [768, 1024], [744, 1133], [844, 390], [667, 375], [720, 450], [390, 844]]) {
        await page.setViewportSize({ width, height });
        await page.goto(`${base}/${file}?at=${END}`);
        await page.waitForSelector('.film-pin.is-set');
        const links = page.locator('a[href^="privacy"]');
        const seen = await Promise.all((await links.all()).map((link) => link.isVisible()));
        assert.ok(seen.some(Boolean), `${width} × ${height}`);
      }
    });
  });

  test(`${file}: Tab goes on from the top to the end of the film`, { skip: !chromium }, async () => {
    await inBrowser({ viewport: { width: 390, height: 844 } }, async (page, base) => {
      await page.goto(`${base}/${file}`);
      await page.waitForSelector('.film-pin.is-set');
      await page.locator('.film-head .actions a').last().focus();
      await page.keyboard.press('Tab');
      assert.ok(await page.evaluate(() => document.activeElement.closest('.film-end') !== null));
      await page.waitForFunction(() => getComputedStyle(document.querySelector('.film-end')).opacity === '1');
      const box = await page.evaluate(() => { const r = document.activeElement.getBoundingClientRect(); return [r.top, r.bottom, innerHeight]; });
      assert.ok(box[0] > 0 && box[1] < box[2], box.join());
    });
  });

  test(`${file}: if the film breaks off, the plain page is whole`, { skip: !chromium }, async () => {
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) await inBrowser({ viewport }, async (page, base) => {
      // One piece it needs isn't there: it stops with the first picture half laid out.
      const html = await read(file), broken = html.replace('class="film-cursor"', 'class="gone"');
      assert.notEqual(broken, html);
      await page.route(`**/${file}`, (route) => route.fulfill({ body: broken, contentType: 'text/html' }));
      const failed = page.waitForEvent('pageerror');
      await page.goto(`${base}/${file}`);
      await failed;
      const at = await page.evaluate(() => ['.film-head h1', '.film-end h2'].map((q) => { const el = document.querySelector(q), r = el.getBoundingClientRect(); return { mid: (r.left + r.right) / 2 - innerWidth / 2, left: r.left, top: r.top + scrollY, seen: el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) }; }));
      for (const { mid, left, top, seen } of at) assert.ok(seen && Math.abs(mid) < 20 && left >= 0 && top >= 0, JSON.stringify({ viewport, at }));
    });
  });

  test(`${file}: without JavaScript it is a page to read`, { skip: !chromium }, async () => {
    await inBrowser({ javaScriptEnabled: false, viewport: { width: 390, height: 844 } }, async (page, base) => {
      await page.goto(`${base}/${file}`);
      for (const part of ['.film-head h1', '.film-head .primary', '.film-still', '.film-caps p >> nth=0', '.film-caps p >> nth=18', '.film-end h2', '.film-end .primary']) assert.ok(await page.locator(part).isVisible(), part);
      assert.equal(await page.locator('.film-world').first().isVisible(), false);
    });
  });
}
