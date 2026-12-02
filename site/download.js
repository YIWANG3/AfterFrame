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

if (typeof document !== 'undefined') fill().catch(() => {});
