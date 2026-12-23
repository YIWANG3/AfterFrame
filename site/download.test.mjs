import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { BUILDS, MIRROR, assetUrl, mirrorUrl, pickBuild, versionOf } from "./download.js";
import { newestLinks, writeLinks } from "./scripts/release-links.mjs";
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

test("pickBuild: the main button's build, from what the browser says", () => {
  const cases = [
    // Chromium on a Mac says the chip and the macOS.
    [{ os: "mac", architecture: "arm", version: "15.1.0", gpu: "ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)" }, "arm64.dmg"],
    [{ os: "mac", architecture: "arm", version: "13.6.0" }, "macOS12-arm64.dmg"],
    [{ os: "mac", architecture: "x86", version: "14.0.0", gpu: "ANGLE (Intel Inc., Intel(R) Iris(TM) Plus Graphics 640)" }, "macOS12-Intel.dmg"],
    // Intel Chrome under Rosetta says x86; the GPU says what the Mac is.
    [{ os: "mac", architecture: "x86", version: "14.5.0", gpu: "ANGLE (Apple, ANGLE Metal Renderer: Apple M1)" }, "arm64.dmg"],
    // Firefox says the GPU only; Safari neither.
    [{ os: "mac", gpu: "Intel(R) HD Graphics 400, or similar" }, "macOS12-Intel.dmg"],
    [{ os: "mac", gpu: "Apple M1, or similar" }, "arm64.dmg"],
    [{ os: "mac", gpu: "Apple GPU" }, "arm64.dmg"],
    [{ os: "windows" }, "x64-setup.exe"],
    [{ os: "other" }, "arm64.dmg"],
  ];
  for (const [computer, build] of cases) assert.equal(pickBuild(computer), build, JSON.stringify(computer));
});

test("both download pages have the main button and a row per build", () => {
  for (const [name, html] of pages) {
    for (const part of ['data-main="github"', 'data-main="mirror"', "data-main-label", "data-main-for"]) assert.ok(html.includes(part), `${name}: ${part}`);
    assert.deepEqual([...html.matchAll(/data-build="([^"]+)"/g)].map((match) => match[1]), BUILDS, name);
  }
});

test("the homepages' first button names Windows on Windows, in the download page's words", () => {
  const agents = {
    windows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
    mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15",
    iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1",
  };
  for (const [home, download] of [["index.html", "download.html"], ["workspace-zh.html", "download-zh.html"]]) {
    const html = fs.readFileSync(new URL(home, import.meta.url), "utf8");
    const [, written] = html.match(new RegExp(`<div class="actions"><a class="primary" href="${download}">([^<]+)<span>`));
    const [, script] = html.match(/<script>(if \(\/Windows NT\/[^<]+)<\/script>/);
    const label = (build) => pages.find(([name]) => name === download)[1].match(new RegExp(`data-build="${build}" data-label="([^"]+)"`))[1];
    const shown = (userAgent) => {
      const text = { data: written };
      const document = { querySelector: (selector) => (selector === ".film-head .primary" ? { firstChild: text } : null) };
      vm.runInNewContext(script, { navigator: { userAgent }, document });
      return text.data.trim();
    };
    assert.equal(shown(agents.windows), label("x64-setup.exe"), home);
    assert.equal(shown(agents.mac), label("arm64.dmg"), home);
    assert.equal(shown(agents.iphone), label("arm64.dmg"), home);
  }
});

// A release as GitHub's API gives it, with the builds named.
const releaseOf = (version, published_at, builds = BUILDS, more = {}) => ({
  tag_name: `v${version}`,
  published_at,
  draft: false,
  prerelease: false,
  assets: builds.map((build) => {
    const name = `AfterFrame-${version}-${build}`;
    return { name, browser_download_url: `https://github.com/YIWANG3/AfterFrame/releases/download/v${version}/${name}` };
  }),
  ...more,
});

test("newestLinks: each build's newest published file", () => {
  const macs = BUILDS.filter((build) => build.endsWith(".dmg"));
  const releases = [
    releaseOf("0.5.30", "2026-12-05T07:09:46Z"),
    releaseOf("0.5.33", "2026-12-30T00:00:00Z", BUILDS, { draft: true }),
    // Published, its Windows installer not up yet.
    releaseOf("0.5.32", "2026-12-28T00:00:00Z", macs),
    releaseOf("0.5.31", "2026-12-21T21:06:27Z"),
    { tag_name: "models", published_at: "2026-12-29T00:00:00Z", draft: false, prerelease: true, assets: [] },
  ];
  const versions = Object.fromEntries(Object.entries(newestLinks(releases)).map(([build, url]) => [build, versionOf(url)]));
  assert.deepEqual(versions, { "arm64.dmg": "0.5.32", "macOS12-arm64.dmg": "0.5.32", "macOS12-Intel.dmg": "0.5.32", "x64-setup.exe": "0.5.31" });
  assert.throws(() => newestLinks([releaseOf("0.5.32", "2026-12-28T00:00:00Z", macs)]), /x64-setup\.exe/);
});

test("writeLinks: no link of the published download pages is the release page's", () => {
  const links = newestLinks([releaseOf("0.5.31", "2026-12-21T21:06:27Z")]);
  for (const [name, html] of pages) {
    const written = writeLinks(html, links);
    assert.ok(html.includes("/releases/latest"), `${name}: written in the repository without a version`);
    assert.ok(!written.includes("/releases/latest"), name);
    for (const build of BUILDS) assert.ok(written.includes(`data-github="${build}" href="${links[build]}"`), `${name}: ${build}`);
    assert.ok(written.includes(`data-main="github" href="${links["arm64.dmg"]}"`), name);
    assert.ok(written.includes(`<span data-release-version>${name === "download-zh.html" ? "版本" : "Version"} 0.5.31</span>`), name);
    // A page that lost a link stops the deploy, not the button.
    assert.throws(() => writeLinks(html.replace('data-github="x64-setup.exe"', ""), links), /x64-setup/);
  }
});
