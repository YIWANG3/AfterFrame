import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { BUILDS, MIRROR, assetUrl, mirrorUrl, suggest } from "./download.js";
import { installers, mirrorBase } from "../apps/desktop/scripts/lib/cos.mjs";

const pages = ["download.html", "download-zh.html"].map((name) => [
  name,
  fs.readFileSync(new URL(name, import.meta.url), "utf8"),
]);

test("assetUrl takes the exact file, so arm64.dmg never picks macOS12-arm64.dmg", () => {
  const release = {
    tag_name: "v0.5.29",
    assets: [
      { name: "AfterFrame-0.5.29-macOS12-arm64.dmg", browser_download_url: "https://x/macos12" },
      { name: "AfterFrame-0.5.29-arm64-mac.zip", browser_download_url: "https://x/zip" },
      { name: "AfterFrame-0.5.29-arm64.dmg", browser_download_url: "https://x/arm64" },
    ],
  };
  assert.equal(assetUrl(release, "arm64.dmg"), "https://x/arm64");
  assert.equal(assetUrl(release, "macOS12-arm64.dmg"), "https://x/macos12");
  // The Windows installer comes later than the DMGs: until then, no link.
  assert.equal(assetUrl(release, "x64-setup.exe"), null);
});

test("the builds are the latest/ files the mirror script writes", () => {
  assert.equal(MIRROR, mirrorBase());
  const written = installers("0.0.0").map((file) => `${mirrorBase()}/${file.latestKey}`);
  assert.deepEqual(BUILDS.map(mirrorUrl), written);
});

test("both download pages list every build on GitHub and on the mirror", () => {
  for (const [name, html] of pages) {
    for (const build of BUILDS) {
      assert.ok(html.includes(`data-github="${build}"`), `${name} has a GitHub link for ${build}`);
      assert.ok(html.includes(`href="${mirrorUrl(build)}"`), `${name} has a mirror link for ${build}`);
    }
    assert.ok(html.includes('<script type="module" src="download.js"></script>'), `${name} loads download.js`);
  }
});

test("suggest: the build for this computer, and whether it's certain", () => {
  const cases = [
    // Chromium on a Mac says the chip and the macOS.
    [{ os: "mac", architecture: "arm", version: "15.1.0", gpu: "ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)" }, "arm64.dmg", true],
    [{ os: "mac", architecture: "arm", version: "13.6.0" }, "macOS12-arm64.dmg", true],
    [{ os: "mac", architecture: "x86", version: "14.0.0", gpu: "ANGLE (Intel Inc., Intel(R) Iris(TM) Plus Graphics 640)" }, "macOS12-Intel.dmg", true],
    // Intel Chrome under Rosetta says x86; the GPU says what the Mac is.
    [{ os: "mac", architecture: "x86", version: "14.5.0", gpu: "ANGLE (Apple, ANGLE Metal Renderer: Apple M1)" }, "arm64.dmg", true],
    // Firefox says the GPU only; Safari neither.
    [{ os: "mac", gpu: "Apple M1, or similar" }, "arm64.dmg", false],
    [{ os: "mac", gpu: "Intel(R) HD Graphics 400, or similar" }, "macOS12-Intel.dmg", true],
    [{ os: "mac", gpu: "Apple GPU" }, "arm64.dmg", false],
    [{ os: "windows" }, "x64-setup.exe", true],
  ];
  for (const [computer, build, sure] of cases) assert.deepEqual(suggest(computer), { build, sure }, JSON.stringify(computer));
  assert.equal(suggest({ os: "mac", architecture: "x86", version: "11.7.0" }), null);
  assert.equal(suggest({ os: "other" }), null);
});

test("both download pages have the block for this computer", () => {
  for (const [name, html] of pages) {
    for (const part of ["data-suggest ", "data-suggest-name", "data-suggest-os", "data-suggest-unsure"]) assert.ok(html.includes(part), `${name}: ${part}`);
    assert.equal(html.match(/<a [^>]*data-suggest-link/g).length, 2, name);
  }
});
