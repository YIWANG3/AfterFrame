import assert from "node:assert/strict";
import test from "node:test";
import { BUILDS, MIRROR, assetUrl, mirrorUrl, pickBuild } from "./download.js";
import { installers, mirrorBase } from "../apps/desktop/scripts/lib/cos.mjs";

test("pickBuild: Windows, Intel Macs, older macOS, and everything else", () => {
  assert.equal(pickBuild({ platform: "Windows", arch: "x86" }), "x64-setup.exe");
  assert.equal(pickBuild({ platform: "Windows", arch: "arm" }), "x64-setup.exe");
  assert.equal(pickBuild({ platform: "macOS", arch: "x86", macVersion: 15 }), "macOS12-Intel.dmg");
  assert.equal(pickBuild({ platform: "macOS", arch: "arm", macVersion: 13 }), "macOS12-arm64.dmg");
  assert.equal(pickBuild({ platform: "macOS", arch: "arm", macVersion: 26 }), "arm64.dmg");
  // Safari tells neither: most Macs are Apple silicon on a current macOS.
  assert.equal(pickBuild({ platform: "macOS", arch: null, macVersion: null }), "arm64.dmg");
  assert.equal(pickBuild({ platform: "Linux" }), null);
  assert.equal(pickBuild({ platform: "Android" }), null);
  assert.equal(pickBuild({ platform: "other" }), null);
});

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

test("the page's mirror links are the latest/ files the mirror script writes", () => {
  assert.equal(MIRROR, mirrorBase());
  const written = installers("0.0.0").map((file) => `${mirrorBase()}/${file.latestKey}`);
  assert.deepEqual(Object.keys(BUILDS).map(mirrorUrl), written);
});
