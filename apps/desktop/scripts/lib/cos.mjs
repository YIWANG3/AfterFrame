// The download mirror for mainland China: a Tencent Cloud COS bucket in Hong
// Kong. GitHub's release downloads fail for about a quarter of mainland
// connections and are slow for the rest; the bucket answers from Hong Kong.
// scripts/mirror-release-cn.mjs fills it, site/download.html and download-zh.html link to it.
//
//   v<version>/<file>   every release, kept; the release notes link here
//   latest/<file>       the current release under a name without the version,
//                       so the site's links never change
//
// Only the installers go up. Installed apps still update from GitHub.

import crypto from "node:crypto";

export const MIRROR = { bucket: "afterframe-dl-1548054176", region: "ap-hongkong" };

export function mirrorHost({ bucket, region } = MIRROR) {
  return `${bucket}.cos.${region}.myqcloud.com`;
}

export function mirrorBase(mirror = MIRROR) {
  return `https://${mirrorHost(mirror)}`;
}

// What a release offers for download (release.sh and the Windows workflow).
const INSTALLERS = [
  { suffix: "arm64.dmg", contentType: "application/x-apple-diskimage" },
  { suffix: "macOS12-arm64.dmg", contentType: "application/x-apple-diskimage" },
  { suffix: "macOS12-Intel.dmg", contentType: "application/x-apple-diskimage" },
  { suffix: "x64-setup.exe", contentType: "application/vnd.microsoft.portable-executable" },
];

export function installers(version) {
  return INSTALLERS.map(({ suffix, contentType }) => {
    const name = `AfterFrame-${version}-${suffix}`;
    return {
      name,
      contentType,
      versionedKey: `v${version}/${name}`,
      latestKey: `latest/AfterFrame-${suffix}`,
    };
  });
}

// RFC 3986, which COS signs with: encodeURIComponent leaves !'()* alone.
export function cosEncode(value) {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function hmacSha1(key, text) {
  return crypto.createHmac("sha1", key).update(text).digest("hex");
}

function canonical(entries) {
  const pairs = Object.entries(entries)
    .map(([key, value]) => [key.toLowerCase(), cosEncode(String(value))])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return {
    list: pairs.map(([key]) => key).join(";"),
    string: pairs.map(([key, value]) => `${key}=${value}`).join("&"),
  };
}

// The Authorization header for one COS request (XML API signature, "q-sign").
// Signs the query parameters and the headers given; send at least `host`.
export function authorization({
  secretId,
  secretKey,
  method,
  pathname,
  params = {},
  headers = {},
  now = Math.floor(Date.now() / 1000),
  ttl = 3600,
}) {
  const keyTime = `${now - 60};${now + ttl}`;
  const signKey = hmacSha1(secretKey, keyTime);
  const query = canonical(params);
  const head = canonical(headers);
  const httpString = `${method.toLowerCase()}\n${pathname}\n${query.string}\n${head.string}\n`;
  const digest = crypto.createHash("sha1").update(httpString).digest("hex");
  const signature = hmacSha1(signKey, `sha1\n${keyTime}\n${digest}\n`);
  return [
    "q-sign-algorithm=sha1",
    `q-ak=${secretId}`,
    `q-sign-time=${keyTime}`,
    `q-key-time=${keyTime}`,
    `q-header-list=${head.list}`,
    `q-url-param-list=${query.list}`,
    `q-signature=${signature}`,
  ].join("&");
}
