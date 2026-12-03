// Download buttons that download. Without JavaScript, or when GitHub can't be
// reached, every [data-download] link keeps its href: the latest release's
// page on GitHub. With it, the page works out which build fits this computer
// and points the buttons straight at that file on GitHub, and each
// [data-download-mirror] link at the same file on the mainland China mirror
// (apps/desktop/scripts/lib/cos.mjs).

const REPO = 'YIWANG3/AfterFrame';
export const MIRROR = 'https://afterframe-dl-1548054176.cos.ap-hongkong.myqcloud.com';

export const BUILDS = {
  'arm64.dmg': { zh: 'Apple 芯片，macOS 14 或更新', en: 'Apple silicon, macOS 14 or later', os: 'mac' },
  'macOS12-arm64.dmg': { zh: 'Apple 芯片，macOS 12 或 13', en: 'Apple silicon, macOS 12 or 13', os: 'mac' },
  'macOS12-Intel.dmg': { zh: 'Intel 芯片，macOS 12 或更新', en: 'Intel, macOS 12 or later', os: 'mac' },
  'x64-setup.exe': { zh: 'Windows 10 或 11，64 位', en: 'Windows 10 or 11, 64-bit', os: 'windows' },
};

// The build for this computer, or null when there is none (Linux, phones).
// arch and macVersion are what the browser could tell; a Mac it can't place
// gets the Apple-silicon build for macOS 14, which most Macs run.
export function pickBuild({ platform, arch, macVersion }) {
  if (platform === 'Windows') return 'x64-setup.exe';
  if (platform !== 'macOS') return null;
  if (arch === 'x86') return 'macOS12-Intel.dmg';
  if (macVersion && macVersion < 14) return 'macOS12-arm64.dmg';
  return 'arm64.dmg';
}

// The release's file for a build: its exact name, so arm64.dmg never picks
// macOS12-arm64.dmg.
export function assetUrl(release, build) {
  const name = `AfterFrame-${release.tag_name.replace(/^v/, '')}-${build}`;
  return release.assets.find((asset) => asset.name === name)?.browser_download_url ?? null;
}

export function mirrorUrl(build) {
  return `${MIRROR}/latest/AfterFrame-${build}`;
}

function gpuArch() {
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    const renderer = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : '';
    if (/Apple M\d/i.test(renderer)) return 'arm';
    if (/Intel|AMD|Radeon|NVIDIA/i.test(renderer)) return 'x86';
  } catch {}
  return null;
}

async function describe(nav) {
  const ua = nav.userAgent || '';
  let platform = nav.userAgentData?.platform;
  if (!platform) {
    if (/Windows/.test(ua)) platform = 'Windows';
    // An iPad asks for the desktop site with a Mac's user agent.
    else if (/Macintosh/.test(ua) && !(nav.maxTouchPoints > 1)) platform = 'macOS';
    else platform = 'other';
  }
  let arch = null;
  let macVersion = null;
  try {
    const hints = await nav.userAgentData?.getHighEntropyValues(['architecture', 'platformVersion']);
    if (hints?.architecture) arch = hints.architecture;
    if (platform === 'macOS' && hints?.platformVersion) macVersion = parseInt(hints.platformVersion, 10);
  } catch {}
  if (platform === 'macOS' && !arch) arch = gpuArch();
  return { platform, arch, macVersion };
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

async function enhance() {
  const zh = document.documentElement.lang.startsWith('zh');
  const build = pickBuild(await describe(navigator));
  if (!build) return;
  const { os } = BUILDS[build];

  document.querySelectorAll('[data-download-mirror]').forEach((link) => { link.href = mirrorUrl(build); });
  document.querySelectorAll('[data-download-build]').forEach((label) => {
    label.textContent = `${BUILDS[build][zh ? 'zh' : 'en']} · `;
    label.hidden = false;
  });
  document.querySelectorAll('[data-download-label]').forEach((label) => {
    label.textContent = os === 'windows'
      ? (zh ? '下载 Windows 版' : 'Download for Windows')
      : (zh ? '下载 macOS 版' : 'Download for macOS');
  });

  try {
    const url = assetUrl(await latestRelease(), build);
    if (url) document.querySelectorAll('[data-download]').forEach((link) => { link.href = url; });
  } catch {}
}

if (typeof document !== 'undefined') enhance();
