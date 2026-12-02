import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { BUILDS, MIRROR, assetUrl, mirrorUrl } from "./download.js";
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
