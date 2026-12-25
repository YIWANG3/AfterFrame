// Only a native picker or a stored source id can introduce a path. A preview
// belongs to one renderer, one catalog generation and one snapshot.
const { randomUUID } = require("node:crypto");
const { stat } = require("node:fs/promises");

// Packages are folders. macOS shows one as a file only while its app is installed.
const SOURCES = {
  lightroom: { name: "Lightroom Classic", extensions: ["lrcat"] },
  captureOne: { name: "Capture One", extensions: ["cocatalog", "cocatalogdb"], isPackage: true },
  trackcrate: { name: "TrackCrate", extensions: ["tccatalog"], isPackage: true },
};

async function targetIdentity(target) {
  const dir = await stat(target, { bigint: true });
  if (!dir.isDirectory()) throw new Error("Target unavailable");
  return String(dir.dev) + "/" + String(dir.ino);
}

function register({ ipcMain, catalog, commands, dialogs, services, media, platform, t }) {
  const plans = new WeakMap();
  ipcMain.handle("workspace:catalog-source", async (event, request) => {
    const { action, id, target } = request;
    const generation = catalog.generation();
    const current = () => target && target === catalog.path() && generation === catalog.generation() && !catalog.isSample();
    const stale = { error: "changed" };
    if (!current()) return { error: "target" };
    try {
      if (action === "list" || action === "unlink") {
        if (!catalog.hasDb()) return { sources: [] };
        const result = await commands.catalogSource({ action, id });
        return current() ? result : stale;
      }
      if (action === "preview") {
        plans.delete(event.sender);
        const selection = { action, id };
        if (!id) {
          const { name, extensions, isPackage } = SOURCES[request.kind];
          const picked = await dialogs.showOpenDialogFor(event, {
            title: name,
            filters: [{ name, extensions }],
            properties: isPackage && platform === "darwin" ? ["openFile", "openDirectory"] : ["openFile"],
          });
          if (picked.canceled || !picked.filePaths[0]) return null;
          selection.path = picked.filePaths[0];
        }
        if (!current()) return stale;
        const identity = await targetIdentity(target);
        if (!current()) return stale;
        const result = await commands.catalogSource(selection);
        if (!current()) return stale;
        if (result.error) return result;
        const { token, revision, inventory, ...summary } = result;
        const key = randomUUID();
        plans.set(event.sender, { key, generation, identity, selection, token, revision, inventory, managed: summary.stats.managed });
        return { ...summary, key };
      }
      const plan = plans.get(event.sender);
      if (action !== "apply" || !plan || plan.key !== request.key || plan.generation !== generation) return stale;
      const args = { ...plan.selection, action, token: plan.token, revision: plan.revision, inventory: plan.inventory, linked: !!request.linked };
      if (plan.managed && request.copy) {
        const pick = await dialogs.showOpenDialogFor(event, {
          title: t()("menu.copyOriginals"), properties: ["openDirectory", "createDirectory"],
        });
        if (pick.canceled || !pick.filePaths[0]) return null;
        args.destination = pick.filePaths[0];
      }
      if (!current() || plan !== plans.get(event.sender)) return stale;
      plans.delete(event.sender);
      const result = await services.pipeline.runCatalogImport(async () => {
        if (await targetIdentity(target) !== plan.identity || !current()) return stale;
        return commands.catalogSource(args);
      });
      if (!current()) return stale;
      media.resetMediaAllowlist();
      return result;
    } catch {
      return current() ? { error: "incomplete" } : stale;
    }
  });
}

module.exports = { register };
