// A country or region by its ISO code, in the interface's language: the
// platform's everyday name (中国, 韩国), which also settles how territories are
// worded (中国香港特别行政区). Null for a code the platform doesn't know.

// How mainland Chinese apps word these three in their own country/region
// pickers; the platform's names are either formal (中国香港特别行政区) or,
// for TW, just the island's name.
const ZH_REGION_LABELS = { TW: "中国台湾", HK: "中国香港", MO: "中国澳门" };
const names = new Map();

export function regionName(code, chinese) {
  if (chinese && ZH_REGION_LABELS[code]) return ZH_REGION_LABELS[code];
  const locale = chinese ? "zh-CN" : "en";
  try {
    if (!names.has(locale)) names.set(locale, new Intl.DisplayNames([locale], { type: "region" }));
    const name = names.get(locale).of(String(code));
    return name && name !== code ? name : null;
  } catch {
    return null;
  }
}
