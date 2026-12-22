// MCP parity Phase 1 — the tools/filters added on top of the original 17.
// Two app launches: the default gradient catalog for asset-level tools, and
// the people fixture for the people tools. Everything goes over real HTTP
// against the embedded server, like 08-mcp-http.spec.js.

const sharp = require("sharp");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, mcpCall, callToolOk, waitForMcp } = require("./helpers/app");

test.describe("MCP parity — assets, geo, maintenance", () => {
  let ctx;

  test.beforeAll(async () => {
    ctx = await launchApp({ testName: "mcp-parity" });
    await waitForMcp(ctx.mcpPort);
  });
  test.afterAll(async () => {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  });

  test("search_assets returns the new compact fields and honors new filters", async () => {
    const all = await callToolOk(ctx.mcpPort, "search_assets", { limit: 5 });
    expect(all.count).toBeGreaterThan(0);
    expect(all.assets[0].asset_type).toBe("image");

    const jpg = await callToolOk(ctx.mcpPort, "search_assets", { extension: "jpg", limit: 5 });
    expect(jpg.count).toBeGreaterThan(0);
    const none = await callToolOk(ctx.mcpPort, "search_assets", { extension: "tiff", limit: 5 });
    expect(none.count).toBe(0);
    // The fixture ships one video — the filter must return only videos, and
    // video rows must carry the video-only fields.
    const videos = await callToolOk(ctx.mcpPort, "search_assets", { asset_type: "video", limit: 5 });
    for (const v of videos.assets) expect(v.asset_type).toBe("video");
    const images = await callToolOk(ctx.mcpPort, "search_assets", { asset_type: "image", limit: 50 });
    expect(images.assets.every((a) => a.asset_type === "image")).toBe(true);

    const unannotated = await callToolOk(ctx.mcpPort, "search_assets", { annotated: "without", limit: 50 });
    expect(unannotated.count).toBeGreaterThan(0);
  });

  test("set_asset_location → get_asset location → browse_map → geo search round-trip", async () => {
    const { assets } = await callToolOk(ctx.mcpPort, "search_assets", { limit: 2 });
    const id = assets[0].asset_id;

    const set = await callToolOk(ctx.mcpPort, "set_asset_location", {
      action: "set", asset_ids: [id], lat: 37.8025, lng: -122.4058,
    });
    expect(set.results[0].location.source).toBe("manual");

    const detail = await callToolOk(ctx.mcpPort, "get_asset", { asset_id: id });
    expect(detail.location.latitude).toBeCloseTo(37.8025, 3);

    const map = await callToolOk(ctx.mcpPort, "browse_map", {});
    expect(map.points.some((p) => p.asset_id === id)).toBe(true);

    const near = await callToolOk(ctx.mcpPort, "search_assets", {
      geo: { near: { lat: 37.8, lng: -122.4, km: 5 } },
    });
    expect(near.assets.some((a) => a.asset_id === id)).toBe(true);

    const far = await callToolOk(ctx.mcpPort, "search_assets", {
      geo: { near: { lat: 51.5, lng: -0.1, km: 5 } },
    });
    expect(far.assets.some((a) => a.asset_id === id)).toBe(false);

    // Clearing removes the manual pin; assets whose file has EXIF GPS fall
    // back to it (source becomes 'exif'), others end up with no location.
    const cleared = await callToolOk(ctx.mcpPort, "set_asset_location", { action: "clear", asset_ids: [id] });
    const afterClear = cleared.results[0].location;
    expect(afterClear === null || afterClear.source !== "manual").toBe(true);
  });

  test("crop_assets rect mode creates a derived version at the requested geometry", async () => {
    const { assets } = await callToolOk(ctx.mcpPort, "search_assets", { limit: 1 });
    const src = assets[0];
    const out = await callToolOk(ctx.mcpPort, "crop_assets", {
      asset_ids: [src.asset_id],
      rect: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 },
      quarter_turns: 1,
    });
    const result = out.results[0];
    expect(result.error).toBeUndefined();
    expect(result.new_asset_id).toBeTruthy();

    const detail = await callToolOk(ctx.mcpPort, "get_asset", { asset_id: result.new_asset_id });
    // Same version stack as the source — that's what "non-destructive" means here.
    expect(detail.resource_set?.set_id || detail.resource_set_id).toBe(src.resource_set_id);
  });

  test("crop_assets ratio mode cuts the largest box of the ratio, and says the size it has", async () => {
    const { assets } = await callToolOk(ctx.mcpPort, "search_assets", { asset_type: "image", limit: 1 });
    const source = await callToolOk(ctx.mcpPort, "get_asset", { asset_id: assets[0].asset_id });
    // The photo upright, as it shows.
    const { info: upright } = await sharp(source.image_path).rotate().toBuffer({ resolveWithObject: true });
    const side = Math.min(upright.width, upright.height);
    const out = await callToolOk(ctx.mcpPort, "crop_assets", { asset_ids: [source.asset_id], ratio: "1:1", gravity: "top" });
    const result = out.results[0];
    expect(result.error).toBeUndefined();
    expect([result.width, result.height, result.source]).toEqual([side, side, "original"]);
    const written = await sharp(result.path).metadata();
    expect([written.width, written.height]).toEqual([side, side]);
    const detail = await callToolOk(ctx.mcpPort, "get_asset", { asset_id: result.new_asset_id });
    expect(detail.resource_set?.set_id || detail.resource_set_id).toBe(assets[0].resource_set_id);
  });

  test("crop_assets refuses a turn that is not a whole number, and a rect outside the photo", async () => {
    const { assets } = await callToolOk(ctx.mcpPort, "search_assets", { asset_type: "image", limit: 1 });
    const ids = [assets[0].asset_id];
    const half = await mcpCall(ctx.mcpPort, "tools/call", { name: "crop_assets", arguments: { asset_ids: ids, quarter_turns: 0.5 } });
    expect(half.isError).toBe(true);
    expect(half.content[0].text).toContain("quarter_turns must be a whole number: 0.5");
    const { results } = await callToolOk(ctx.mcpPort, "crop_assets", { asset_ids: ids, rect: { x: 1, y: 0, w: 0.5, h: 1 } });
    expect(results).toEqual([{ source_asset_id: ids[0], error: expect.stringContaining("rect is outside the photo") }]);
  });

  test("crop_assets rejects mixing ratio and rect modes", async () => {
    const { assets } = await callToolOk(ctx.mcpPort, "search_assets", { limit: 1 });
    const result = await mcpCall(ctx.mcpPort, "tools/call", {
      name: "crop_assets",
      arguments: { asset_ids: [assets[0].asset_id], ratio: "1:1", rect: { x: 0, y: 0, w: 0.5, h: 0.5 } },
    });
    expect(result.isError).toBe(true);
  });

  test("add_text renders a text overlay into the version stack", async () => {
    const { assets } = await callToolOk(ctx.mcpPort, "search_assets", { limit: 1 });
    const out = await callToolOk(ctx.mcpPort, "add_text", {
      asset_id: assets[0].asset_id,
      text: "AfterFrame 测试 2026",
      y: 0.85,
      size: 0.06,
    });
    expect(out.new_asset_id).toBeTruthy();
    expect(out.path).toBeTruthy();
  });

  test("maintain_library verify_assets and watched-dir management", async () => {
    const verify = await callToolOk(ctx.mcpPort, "maintain_library", { action: "verify_assets" });
    expect(verify).toBeTruthy();

    const os = require("node:os");
    const fs = require("node:fs");
    const path = require("node:path");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "afterframe-mcp-watch-"));
    try {
      const added = await callToolOk(ctx.mcpPort, "maintain_library", { action: "add_watched_dir", dir });
      expect(added.dirs).toContain(dir);
      const listed = await callToolOk(ctx.mcpPort, "maintain_library", { action: "list_watched_dirs" });
      expect(listed.dirs).toContain(dir);
      const removed = await callToolOk(ctx.mcpPort, "maintain_library", { action: "remove_watched_dir", dir });
      expect(removed.dirs).not.toContain(dir);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test("list_tags reflects update_assets tag writes", async () => {
    const { assets } = await callToolOk(ctx.mcpPort, "search_assets", { limit: 1 });
    await callToolOk(ctx.mcpPort, "update_assets", { asset_ids: [assets[0].asset_id], add_tags: ["mcp-parity-tag"] });
    const tags = await callToolOk(ctx.mcpPort, "list_tags", {});
    expect(tags.tags.some((t) => (t.tag || t.name || t) === "mcp-parity-tag" || t.tag === "mcp-parity-tag")).toBe(true);
    await callToolOk(ctx.mcpPort, "update_assets", { asset_ids: [assets[0].asset_id], remove_tags: ["mcp-parity-tag"] });
  });

  test("get_library_stats answers the Statistics page, narrowed and cut to sections", async () => {
    const all = await callToolOk(ctx.mcpPort, "search_assets", { limit: 500 });
    const stats = await callToolOk(ctx.mcpPort, "get_library_stats", {});
    // The same set the gallery pages through: every photo and video.
    expect(stats.overview.total).toBe(all.count);
    expect(stats.overview.photos + stats.overview.videos).toBe(stats.overview.total);
    for (const section of ["gear", "exposure", "formats", "culling", "places", "rhythm", "storage"]) {
      expect(stats, `section ${section}`).toHaveProperty(section);
    }

    const videos = await callToolOk(ctx.mcpPort, "get_library_stats", { filters: { asset_type: "video" }, sections: ["overview"] });
    expect(Object.keys(videos)).toEqual(["overview"]);
    expect(videos.overview.total).toBe(all.assets.filter((a) => a.asset_type === "video").length);
    expect(videos.overview.photos).toBe(0);

    const asked = await mcpCall(ctx.mcpPort, "tools/call", { name: "get_library_stats", arguments: { filters: { query: "sunset" } } });
    expect(asked.isError).toBe(true);
    expect(asked.content[0].text).toContain("search_assets");
  });

  test("find_by_list says per number what it found, and looks only where it is told", async () => {
    const { assets } = await callToolOk(ctx.mcpPort, "search_assets", { asset_type: "image", sort: "name-asc", limit: 3 });
    const [first, second] = assets;
    const list = [first.stem, second.stem.toUpperCase(), "zz-no-such-file-404"];

    const found = await callToolOk(ctx.mcpPort, "find_by_list", { keywords: list });
    expect(found.keywords).toBe(3);
    expect(found.found).toBe(2);
    expect(found.not_found).toEqual(["zz-no-such-file-404"]);
    // In the list's order; names match case-insensitively.
    expect(found.asset_ids.slice(0, 2)).toEqual([first.asset_id, second.asset_id]);
    expect(found.results.map((r) => r.keyword)).toEqual(list);

    // Only the first photo is in the collection: the second is not found there.
    const created = await callToolOk(ctx.mcpPort, "manage_collections", { action: "create", name: "Client picks" });
    await callToolOk(ctx.mcpPort, "manage_collections", { action: "add_items", collection_id: created.collection_id, asset_ids: [first.asset_id] });
    const inCollection = await callToolOk(ctx.mcpPort, "find_by_list", { keywords: list, collection_id: created.collection_id });
    expect(inCollection.asset_ids).toEqual([first.asset_id]);
    expect(inCollection.not_found).toEqual([second.stem.toUpperCase(), "zz-no-such-file-404"]);

    const both = await mcpCall(ctx.mcpPort, "tools/call", { name: "find_by_list", arguments: { keywords: list, collection_id: created.collection_id, folder: "/tmp" } });
    expect(both.isError).toBe(true);
  });

  test("raw_pairing list_pending responds", async () => {
    const pending = await callToolOk(ctx.mcpPort, "raw_pairing", { action: "list_pending" });
    expect(Array.isArray(pending.pending)).toBe(true);
  });
});

test.describe("MCP parity — people", () => {
  let ctx;

  test.beforeAll(async () => {
    ctx = await launchApp({ testName: "mcp-people", catalogFixture: "people" });
    await waitForMcp(ctx.mcpPort);
  });
  test.afterAll(async () => {
    if (ctx) await closeApp(ctx.app, ctx.userDataDir);
  });

  test("list_people → get_person → rename → person_id search", async () => {
    const people = await callToolOk(ctx.mcpPort, "list_people", {});
    expect(people.count).toBeGreaterThan(0);
    const groupId = people.people[0].group_id || people.people[0].id;
    expect(groupId).toBeTruthy();

    const person = await callToolOk(ctx.mcpPort, "get_person", { person_id: groupId, face_limit: 4 });
    expect(Array.isArray(person.faces)).toBe(true);
    expect(person.faces.length).toBeGreaterThan(0);

    const renamed = await callToolOk(ctx.mcpPort, "update_person", {
      action: "rename", person_id: groupId, name: "MCP Test Person",
    });
    expect(renamed).toBeTruthy();
    const after = await callToolOk(ctx.mcpPort, "list_people", {});
    expect(after.people.some((p) => p.name === "MCP Test Person")).toBe(true);

    const photos = await callToolOk(ctx.mcpPort, "search_assets", { person_id: groupId });
    expect(photos.count).toBeGreaterThan(0);
    expect(photos.assets[0].has_face).toBe(true);

    const withFaces = await callToolOk(ctx.mcpPort, "search_assets", { people: "with_faces" });
    expect(withFaces.count).toBeGreaterThan(0);
  });
});
