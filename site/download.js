// The download pages list every build with a GitHub link and a mainland China
// mirror link (apps/desktop/scripts/lib/cos.mjs). The mirror links are fixed;
// GitHub's file names carry the version, so the deploy writes the newest files'
// links into the published pages (scripts/release-links.mjs), and here each
// [data-github] link is pointed at a newer file if GitHub's API has one. Without
// JavaScript, or when the API can't be reached (mainland China), the links stay
// on the files the deploy wrote. Only the pages in the repository, never
// deployed, start on the latest release's page.

export const REPO = 'YIWANG3/AfterFrame';
export const MIRROR = 'https://afterframe-dl-1548054176.cos.ap-hongkong.myqcloud.com';
export const BUILDS = ['arm64.dmg', 'macOS12-arm64.dmg', 'macOS12-Intel.dmg', 'x64-setup.exe'];

// The release's file for a build: its exact name, so arm64.dmg never picks
// macOS12-arm64.dmg.
export function assetUrl(release, build) {
  const name = `AfterFrame-${release.tag_name.replace(/^v/, '')}-${build}`;
  return release.assets.find((asset) => asset.name === name)?.browser_download_url ?? null;
}

// The version a file's link is of, null for the release page's.
export function versionOf(url) {
  return url.match(/\/releases\/download\/v([^/]+)\//)?.[1] ?? null;
}

export function versionText(version, zh) {
  return zh ? `版本 ${version}` : `Version ${version}`;
}

export function mirrorUrl(build) {
  return `${MIRROR}/latest/AfterFrame-${build}`;
}

// The main button's build, from what the browser says of the computer. A Mac
// that says nothing (Safari) is most likely Apple silicon on a recent macOS,
// and so is the page's own default; the others are listed below.
//   architecture   'arm' | 'x86' | '' (Chromium; Intel Chrome on Apple silicon
//                  says x86)
//   version        macOS's, from Chromium: '14.6.1'; '' when not said (the user
//                  agent's own has been 10.15.7 since 2020)
//   gpu            WebGL's renderer: 'Apple M2' is Apple silicon; Safari says
//                  'Apple GPU' on every Mac
export function pickBuild({ os, architecture = '', version = '', gpu = '' }) {
  if (os === 'windows') return 'x64-setup.exe';
  if (os !== 'mac') return 'arm64.dmg';
  const apple = /Apple M\d/.test(gpu) || architecture === 'arm';
  if (!apple && (architecture === 'x86' || /Intel|AMD|Radeon|NVIDIA/i.test(gpu))) return 'macOS12-Intel.dmg';
  const major = Number.parseInt(version, 10) || 0;
  return apple && major && major < 14 ? 'macOS12-arm64.dmg' : 'arm64.dmg';
}

async function thisComputer() {
  const ua = navigator.userAgent;
  const platform = navigator.userAgentData?.platform || '';
  const phone = /Android|iPhone|iPad|iPod|Mobile/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const os = phone ? 'other'
    : platform === 'macOS' || (!platform && /Macintosh/.test(ua)) ? 'mac'
    : platform === 'Windows' || (!platform && /Windows NT/.test(ua)) ? 'windows' : 'other';
  if (os !== 'mac') return { os };
  let hints = {};
  try { hints = await navigator.userAgentData?.getHighEntropyValues(['architecture', 'platformVersion']) ?? {}; } catch {}
  let gpu = '';
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    gpu = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  } catch {}
  return { os, architecture: hints.architecture, version: hints.platformVersion, gpu };
}

// The main button takes that build's links, words and version; its own row goes
// from the list of the others.
async function setMain() {
  const build = pickBuild(await thisComputer());
  const rows = [...document.querySelectorAll('[data-build]')];
  const row = rows.find((item) => item.dataset.build === build);
  if (!row) return;
  for (const item of rows) item.hidden = item === row;
  document.querySelector('[data-main-label]').textContent = row.dataset.label;
  document.querySelector('[data-main-for]').textContent = row.querySelector('span').textContent;
  document.querySelector('[data-main="mirror"]').href = row.querySelector('[data-mirror]').href;
  // The GitHub link can change once GitHub answers (fill). The version is the
  // link's own: a new release has its Windows installer later than its DMGs.
  const github = row.querySelector('[data-github]');
  const zh = document.documentElement.lang.startsWith('zh');
  const copy = () => {
    document.querySelector('[data-main="github"]').href = github.href;
    const version = versionOf(github.href);
    if (version) document.querySelector('[data-release-version]').textContent = versionText(version, zh);
  };
  copy();
  new MutationObserver(copy).observe(github, { attributes: true, attributeFilter: ['href'] });
}

async function latestRelease() {
  const key = 'afterframe-latest-release';
  try {
    const cached = JSON.parse(sessionStorage.getItem(key));
    if (cached?.tag_name) return cached;
  } catch {}
  const response = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  const { tag_name, assets } = await response.json();
  const release = { tag_name, assets: assets.map(({ name, browser_download_url }) => ({ name, browser_download_url })) };
  try { sessionStorage.setItem(key, JSON.stringify(release)); } catch {}
  return release;
}

async function fill() {
  const release = await latestRelease();
  document.querySelectorAll('[data-github]').forEach((link) => {
    const url = assetUrl(release, link.dataset.github);
    if (url) link.href = url;
  });
}

if (typeof document !== 'undefined') {
  fill().catch(() => {});
  setMain().catch(() => {});
}
