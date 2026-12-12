// The pictures under the home page's demos: each demo's own first frame, per
// language and theme, into docs/assets/demo/. Run it after a change to what a
// demo starts on, or to the app's look, against the dev server:
//
//   npx vite --port 5190 &
//   node scripts/demo-posters.mjs http://localhost:5190
import { chromium } from "@playwright/test";
import sharp from "sharp";
import path from "node:path";
import { fileURLToPath } from "node:url";

const base = process.argv[2] || "http://localhost:5190";
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../docs/assets/demo");
const TOURS = ["overview", "library", "collections", "tags", "find-by-list", "tools", "handwriting", "collage", "ai", "agent", "people"];

const browser = await chromium.launch();
for (const [lang, name] of [["zh-CN", "cn"], ["en", "en"]]) {
  for (const theme of ["dark", "light"]) {
    for (const tour of TOURS) {
      // The size the home page gives the app (site/demo.js).
      const page = await browser.newPage({ viewport: { width: 1120, height: 700 }, deviceScaleFactor: 1.5 });
      await page.goto(`${base}/demo.html?poster&lang=${lang}&theme=${theme}&tour=${tour}`);
      await page.waitForFunction("document.querySelector('.af-demo-curtain')?.style.opacity === '0'", null, { timeout: 60_000 });
      await page.waitForTimeout(600);
      await sharp(await page.screenshot({ omitBackground: true })).webp({ quality: 80, alphaQuality: 100 }).toFile(path.join(out, `${name}-${theme}-${tour}.webp`));
      await page.close();
    }
  }
}
await browser.close();
