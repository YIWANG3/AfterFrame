const test = require("node:test");
const assert = require("node:assert/strict");

const { register } = require("./browse");

function setup(isTakingIn) {
  const handlers = new Map();
  const refreshed = [];
  register({
    ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
    commands: {
      refreshAssets: async (paths) => {
        refreshed.push(paths);
        return { requested: paths.length, refreshed: paths.length, deferred: 0, failed: 0 };
      },
    },
    catalog: { state: () => ({ currentCatalogPath: "/lib.afcatalog", catalogHasDb: () => true }) },
    heldOriginals: { isTakingIn },
  });
  return { refreshed, refresh: (paths) => handlers.get("workspace:refresh-assets")({}, paths) };
}

test("refresh-assets leaves a photo that is being overwritten to that overwrite, for later", async () => {
  const { refreshed, refresh } = setup((file) => file === "/edited.jpg");
  assert.deepEqual(await refresh(["/a.jpg", "/edited.jpg"]), { requested: 2, refreshed: 1, deferred: 1, failed: 0 });
  assert.deepEqual(await refresh(["/edited.jpg"]), { requested: 1, refreshed: 0, deferred: 1, failed: 0 });
  assert.deepEqual(await refresh(["/a.jpg", "/a.jpg"]), { requested: 1, refreshed: 1, deferred: 0, failed: 0 });
  assert.deepEqual(refreshed, [["/a.jpg"], ["/a.jpg"]]);
});
