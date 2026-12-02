// The download pages list every build with a GitHub link and a mainland China
// mirror link (apps/desktop/scripts/lib/cos.mjs). The mirror links are fixed;
// GitHub's file names carry the version, so each [data-github] link starts on
// the latest release's page and is pointed at its file here, once GitHub's API
// says what the latest release is. Without JavaScript, or when the API can't
// be reached, the links stay on the release page.

const REPO = 'YIWANG3/AfterFrame';
export const MIRROR = 'https://afterframe-dl-1548054176.cos.ap-hongkong.myqcloud.com';
export const BUILDS = ['arm64.dmg', 'macOS12-arm64.dmg', 'macOS12-Intel.dmg', 'x64-setup.exe'];

// The release's file for a build: its exact name, so arm64.dmg never picks
// macOS12-arm64.dmg.
export function assetUrl(release, build) {
  const name = `AfterFrame-${release.tag_name.replace(/^v/, '')}-${build}`;
  return release.assets.find((asset) => asset.name === name)?.browser_download_url ?? null;
}

export function mirrorUrl(build) {
  return `${MIRROR}/latest/AfterFrame-${build}`;
}

// The build for this computer, from what its browser says, and whether that is
// certain; null when there is none (a phone, Linux, a macOS too old).
//   os             'mac' | 'windows' | 'other'
//   architecture   'arm' | 'x86' | '' (Chromium says; an Intel Chrome on Apple
//                  silicon says x86)
//   version        macOS's, as Chromium says it: '14.6.1'; '' when not said (the
//                  user agent's own has been 10.15.7 since 2020)
//   gpu            WebGL's renderer: 'Apple M2' is Apple silicon; Safari says
//                  'Apple GPU' on every Mac, which says nothing
export function suggest({ os, architecture = '', version = '', gpu = '' }) {
  if (os === 'windows') return { build: 'x64-setup.exe', sure: true };
  if (os !== 'mac') return null;
  const major = Number.parseInt(version, 10) || 0;
  if (major && major < 12) return null;
  const apple = /Apple M\d/.test(gpu) || (architecture === 'arm');
  const intel = !apple && (architecture === 'x86' || /Intel|AMD|Radeon|NVIDIA/i.test(gpu));
  if (intel) return { build: 'macOS12-Intel.dmg', sure: true };
  if (apple && major && major < 14) return { build: 'macOS12-arm64.dmg', sure: true };
  // Apple silicon, or a Mac that won't say: most of them are.
  return { build: 'arm64.dmg', sure: apple && major >= 14 };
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

// The block above the list: the same two links as that build's row has.
async function showSuggestion() {
  const block = document.querySelector('[data-suggest]');
  const pick = block && suggest(await thisComputer());
  if (!pick) return;
  const row = document.querySelector(`[data-github="${pick.build}"]`).closest('li');
  block.querySelector('[data-suggest-name]').textContent = row.querySelector('.build').firstChild.textContent;
  block.querySelector('[data-suggest-os]').textContent = row.querySelector('.build > span').textContent;
  block.querySelector('[data-suggest-unsure]').hidden = pick.sure;
  const label = block.querySelector('[data-suggest-label]');
  if (!pick.sure) label.textContent = label.dataset.unsure;
  // Read when clicked: the GitHub link is filled in once GitHub answers.
  const links = row.querySelectorAll('a');
  block.querySelectorAll('a[data-suggest-link]').forEach((link, i) => {
    const copy = () => { link.href = links[i].href; };
    copy();
    new MutationObserver(copy).observe(links[i], { attributes: true, attributeFilter: ['href'] });
  });
  row.setAttribute('aria-current', 'true');
  block.hidden = false;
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
  const zh = document.documentElement.lang.startsWith('zh');
  const version = release.tag_name.replace(/^v/, '');
  document.querySelectorAll('[data-release-version]').forEach((label) => {
    label.textContent = zh ? `最新版本 ${version}` : `Latest: ${version}`;
  });
  document.querySelectorAll('[data-github]').forEach((link) => {
    const url = assetUrl(release, link.dataset.github);
    if (url) link.href = url;
  });
}

if (typeof document !== 'undefined') {
  fill().catch(() => {});
  showSuggestion().catch(() => {});
}
