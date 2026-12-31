import { describe, expect, it } from "vitest";

import {
  browseCount,
  collapseRootPaths,
  determineImportMode,
  displaySize,
  galleryInfoLabel,
  escapePathLabel,
  fileName,
  formatBytes,
  formatDayRange,
  formatDownload,
  formatDuration,
  formatTimestamp,
  localFileUrl,
  navItems,
  pathSeparator,
} from "./format";
import { filesReplaced, timesReplaced } from "./replacedFiles";

describe("path helpers", () => {
  it("collapses duplicate and nested roots without collapsing sibling prefixes", () => {
    expect(collapseRootPaths([
      "/photos/2026/trip",
      "/photos",
      "/photoshop",
      "/photos/2025",
      "/photos",
    ])).toEqual(["/photos", "/photoshop"]);
  });

  it("normalizes Windows separators", () => {
    expect(collapseRootPaths(["C:\\Photos", "C:\\Photos\\2026", "D:\\Exports"])).toEqual([
      "C:/Photos",
      "D:/Exports",
    ]);
    expect(fileName("C:\\Photos\\frame.jpg")).toBe("frame.jpg");
  });

  it("takes a folder's name with or without a trailing separator", () => {
    expect(fileName("C:\\Photos\\2026 Trip\\")).toBe("2026 Trip");
    expect(fileName("/Users/me/Pictures/")).toBe("Pictures");
    expect(fileName("C:\\Users\\me\\Pictures\\中文相册\\莫罗岩.jpg")).toBe("莫罗岩.jpg");
  });

  it("shortens long paths with their own separator", () => {
    expect(escapePathLabel("/Users/me/Pictures/2026/trip/a.jpg")).toBe(".../2026/trip/a.jpg");
    expect(escapePathLabel("C:\\Users\\me\\Pictures\\2026\\a.jpg")).toBe("...\\Pictures\\2026\\a.jpg");
    expect(escapePathLabel("/short/a.jpg")).toBe("/short/a.jpg");
    expect(escapePathLabel("")).toBe("Not linked");
  });

  it("tells a Windows path's separator from a POSIX one", () => {
    expect(pathSeparator("C:\\Users\\me\\Pictures")).toBe("\\");
    expect(pathSeparator("\\\\nas\\photos")).toBe("\\");
    expect(pathSeparator("/Users/me/Pictures")).toBe("/");
    expect(pathSeparator("C:/Users/me")).toBe("/");
    expect(pathSeparator("")).toBe("/");
  });
});

describe("localFileUrl", () => {
  it("is the file over media://, each part of the path encoded", () => {
    expect(localFileUrl("/photos/a b/#1?.jpg")).toBe("media:///photos/a%20b/%231%3F.jpg");
    expect(localFileUrl("")).toBe("");
    expect(localFileUrl(null)).toBe("");
  });

  it("leaves what the browser can load as it is", () => {
    for (const url of ["blob:http://x/1#a.jpg", "data:image/png;base64,AA==", "https://x/a.jpg", "media:///a.jpg"]) {
      expect(localFileUrl(url)).toBe(url);
    }
  });

  it("carries the revision it is given", () => {
    expect(localFileUrl("/a.jpg", "2026-12-03 10:00:00")).toBe("media:///a.jpg?r=2026-12-03%2010%3A00%3A00");
    expect(localFileUrl("/a.jpg", undefined)).toBe("media:///a.jpg");
    expect(localFileUrl("blob:http://x/1#a.jpg", 7)).toBe("blob:http://x/1#a.jpg?r=7");
  });

  it("is another URL each time this session replaced the file, with a revision and without", () => {
    const file = "/photos/replaced.jpg";
    const urls = new Set([localFileUrl(file), localFileUrl(file, "t1")]);
    filesReplaced([file, file, null, undefined]);
    expect(timesReplaced(file)).toBe(1);
    expect(localFileUrl(file)).toBe("media:///photos/replaced.jpg?r=1");
    urls.add(localFileUrl(file)).add(localFileUrl(file, "t1"));
    filesReplaced([file]);
    urls.add(localFileUrl(file)).add(localFileUrl(file, "t1"));
    expect(urls.size).toBe(6);
    expect(localFileUrl("/photos/another.jpg")).toBe("media:///photos/another.jpg");
  });
});

describe("import mode", () => {
  it("distinguishes source-only, processed-only and combined imports", () => {
    expect(determineImportMode({}, { rawDirs: ["/raw"] })).toBe("source_only");
    expect(determineImportMode({}, { imageDirs: ["/images"] })).toBe("processed_only");
    expect(determineImportMode({}, { rawDirs: ["/raw"], imageDirs: ["/images"] })).toBe("combined");
  });

  it("uses existing catalog contents to choose an incremental mode", () => {
    expect(determineImportMode({ image_assets: 2 }, { rawDirs: ["/raw"] })).toBe("source_with_media");
    expect(determineImportMode({ raw_assets: 2 }, { imageDirs: ["/images"] })).toBe("processed_with_sources");
  });
});

describe("formatDownload", () => {
  it("counts in the thousands a download page does, and says how much of it is there", () => {
    expect([40_076_226, 999_600_000, 1_535_640_448].map((bytes) => formatDownload(bytes))).toEqual(["40 MB", "1000 MB", "1.54 GB"]);
    expect(formatDownload(1_535_640_448, 0)).toBe("0 MB / 1.54 GB");
    expect(formatDownload(1_535_640_448, 0.43)).toBe("660 MB / 1.54 GB");
    expect(formatDownload(1_535_640_448, 1)).toBe("1.54 GB / 1.54 GB");
  });
});

describe("formatBytes", () => {
  it("formats valid sizes and rejects empty or invalid values", () => {
    expect(formatBytes(1536)).toBe("2 KB");
    expect(formatBytes(1024 ** 2)).toBe("1.0 MB");
    expect(formatBytes(2.84 * 1024 ** 4)).toBe("2.84 TB");
    expect(formatBytes(0)).toBeNull();
    expect(formatBytes(-1)).toBeNull();
  });

  it("leaves the decimal off megabytes when asked, and off nothing else", () => {
    const sizes = [undefined, 1536, 1024 ** 2, 125.4 * 1024 ** 2, 125.6 * 1024 ** 2, 1.5 * 1024 ** 3];
    expect(sizes.map((size) => formatBytes(size))).toEqual([null, "2 KB", "1.0 MB", "125.4 MB", "125.6 MB", "1.5 GB"]);
    expect(sizes.map((size) => formatBytes(size, { wholeMB: true }))).toEqual([null, "2 KB", "1 MB", "125 MB", "126 MB", "1.5 GB"]);
  });
});

describe("formatDuration", () => {
  it("rounds to the nearest second, or as it is told", () => {
    const seconds = [null, NaN, -1, 0.4, 0.5, 59.4, 59.5, 61.7, 3599.5, 3725.9];
    expect(seconds.map((s) => formatDuration(s))).toEqual(["0:00", "0:00", "0:00", "0:00", "0:01", "0:59", "1:00", "1:02", "1:00:00", "1:02:06"]);
    expect(seconds.map((s) => formatDuration(s, { round: Math.floor }))).toEqual(["0:00", "0:00", "0:00", "0:00", "0:00", "0:59", "0:59", "1:01", "59:59", "1:02:05"]);
  });
});

describe("All Assets count", () => {
  it("counts the RAW files and videos imported as photos, not only exports", () => {
    const summary = { image_assets: 39, raw_assets: 2604, browse_assets: 2669 };
    expect(browseCount(summary)).toBe(2669);
    expect(navItems(summary).find((item) => item.key === "all").count).toBe(2669);
    // An older sidecar reports exports only.
    expect(browseCount({ image_assets: 39 })).toBe(39);
    expect(browseCount(null)).toBe(0);
  });
});

describe("formatTimestamp", () => {
  const shown = (date) => date.toLocaleString([], { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

  it("reads the catalog's own zoneless stamps as UTC", () => {
    // SQLite CURRENT_TIMESTAMP, as an import is stamped.
    expect(formatTimestamp("2026-10-05 03:37:05", { zoneless: "utc" })).toBe(shown(new Date(Date.UTC(2026, 9, 5, 3, 37, 5))));
    // A time that says its zone keeps it either way.
    expect(formatTimestamp("2026-10-05T03:37:05+00:00", { zoneless: "utc" })).toBe(shown(new Date(Date.UTC(2026, 9, 5, 3, 37, 5))));
    expect(formatTimestamp("2026-10-05T03:37:05+00:00")).toBe(shown(new Date(Date.UTC(2026, 9, 5, 3, 37, 5))));
  });

  it("shows a capture time as the camera's clock wrote it", () => {
    expect(formatTimestamp("2024-01-02T18:05:00")).toBe(shown(new Date(2024, 0, 2, 18, 5, 0)));
  });

  it("passes through what it can't read, and says Unknown for nothing", () => {
    expect(formatTimestamp("not a date", { zoneless: "utc" })).toBe("not a date");
    expect(formatTimestamp("2025:03:02T10:00:00")).toBe("2025:03:02T10:00:00");
    expect(formatTimestamp(null)).toBe("Unknown");
  });
});

describe("formatDayRange", () => {
  // Intl puts thin and no-break spaces around the en dash.
  const plain = (text) => text.replace(/[\u2009\u202f\u00a0]/g, " ");

  it("writes Chinese ranges the way they are said, never with a stray 日:", () => {
    expect(formatDayRange("2024-01-02", "2024-01-06", "zh-CN", 2026)).toBe("2024年1月2日–6日");
    expect(formatDayRange("2024-01-30", "2024-02-02", "zh-CN", 2026)).toBe("2024年1月30日–2月2日");
    expect(formatDayRange("2023-12-30", "2024-01-02", "zh-CN", 2026)).toBe("2023年12月30日–2024年1月2日");
    expect(formatDayRange("2024-01-02", "2024-01-02", "zh-CN", 2026)).toBe("2024年1月2日");
    expect(formatDayRange("2026-01-02", "2026-01-06", "zh-CN", 2026)).toBe("1月2日–6日");
  });

  it("uses the platform's range format for English", () => {
    expect(plain(formatDayRange("2024-01-02", "2024-01-06", "en", 2026))).toBe("Jan 2 – 6, 2024");
    expect(plain(formatDayRange("2024-01-30", "2024-02-02", "en", 2026))).toBe("Jan 30 – Feb 2, 2024");
    expect(plain(formatDayRange("2023-12-30", "2024-01-02", "en", 2026))).toBe("Dec 30, 2023 – Jan 2, 2024");
    expect(plain(formatDayRange("2026-01-02", "2026-01-06", "en", 2026))).toBe("Jan 2 – 6");
    expect(plain(formatDayRange("2024-01-02", "2024-01-02", "en", 2026))).toBe("Jan 2, 2024");
  });
});

describe("displaySize", () => {
  const item = (width, height, display_shape) => ({ image_metadata: { width, height }, display_shape });

  it("turns the stored size round when the photo shows the other way up", () => {
    // A camera's upright shot: landscape pixels, shown portrait.
    expect(displaySize(item(6000, 4000, "portrait"))).toEqual({ width: 4000, height: 6000 });
    expect(displaySize(item(4000, 6000, "landscape"))).toEqual({ width: 6000, height: 4000 });
  });

  it("is what the gallery caption shows", () => {
    expect(galleryInfoLabel({ ...item(6000, 4000, "portrait"), image_metadata: { width: 6000, height: 4000, file_size: 2048 } })).toBe("4000 × 6000 · 2 KB");
  });

  it("keeps the stored size when it already agrees, or nothing is known", () => {
    expect(displaySize(item(6000, 4000, "landscape"))).toEqual({ width: 6000, height: 4000 });
    expect(displaySize(item(6000, 4000, null))).toEqual({ width: 6000, height: 4000 });
    expect(displaySize(item(500, 500, "portrait"))).toEqual({ width: 500, height: 500 });
    expect(displaySize({})).toEqual({ width: 0, height: 0 });
  });
});
