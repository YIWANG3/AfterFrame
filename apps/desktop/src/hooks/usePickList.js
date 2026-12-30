import { useTranslation } from "react-i18next";
import api from "../api";
import { scopeFromRules } from "./workspaceLogic";

// The save panel supplies the directory. A collection name is only a
// suggestion for the last component, even if it contains slashes.
function suggestedName(name) {
  const safe = name.replace(/[\\/:*?"<>|\p{Cc}]/gu, "-").trim();
  return Array.from(safe).slice(0, 48).join("");
}

export default function usePickList({ workspaceRef, itemById, pushToast }) {
  const { t } = useTranslation("nav");
  const fail = (title, message) => pushToast({ title, message, tone: "error", ttl: 5000 });

  async function save(items, collectionName) {
    if (items.some((item) => !item.image_path)) {
      return fail(t(collectionName ? "pickList.collectionFailed" : "pickList.changed"));
    }
    const name = collectionName && suggestedName(collectionName);
    try {
      const result = await api.savePickList({
        title: t(collectionName ? "pickList.collectionTitle" : "pickList.title"),
        defaultName: name ? t("pickList.collectionName", { name }) : t("pickList.defaultName"),
        headings: [t("pickList.filename"), t("filter.rating"), t("filter.flag")],
        flags: { pick: t("flag.pick"), reject: t("flag.reject"), none: t("flag.unflagged") },
        rows: items.map((item) => ({ file: item.image_path, rating: item.app_rating, flag: item.app_flag })),
      });
      if (result === "cancelled") return;
      if (result === "saved") {
        pushToast({ title: t("pickList.saved", { count: items.length }), ttl: 3000 });
      } else {
        fail(result === "link" ? t("pickList.link") : t("pickList.invalidTarget"));
      }
    } catch (error) {
      fail(t(collectionName ? "pickList.collectionSaveFailed" : "pickList.failed"), error?.spaceError ? error.message : undefined);
    }
  }

  function exportPickList(ids) {
    // The map follows the gallery order, independently of selection order.
    const selected = new Set((ids || []).filter(Boolean));
    if (!selected.size) return;
    const items = [];
    for (const [id, item] of itemById) {
      if (selected.has(id)) items.push(item);
    }
    if (items.length !== selected.size) return fail(t("pickList.changed"));
    return save(items);
  }

  async function exportCollectionList(id) {
    const workspace = workspaceRef.current;
    const catalog = workspace.info?.catalogPath;
    const collection = workspace.collections.find((entry) => entry.collection_id === id);
    if (!catalog || !collection) return fail(t("pickList.collectionFailed"));

    // Read the same scope as opening this collection, without navigating
    // or inheriting a temporary gallery search. One compact index includes
    // every page and all three fields, even when originals are offline.
    const options = { galleryIndex: true, limit: -1 };
    let items;
    try {
      if (collection.kind === "smart") {
        const scope = scopeFromRules(collection, workspace.librarySort);
        if (!scope) return fail(t("pickList.collectionFailed"));
        items = await api.browseImages({ ...options, status: scope.status, base: scope.base, sort: scope.sort });
      } else {
        items = await api.browseCollection(id, {
          ...options, sort: workspace.librarySort, includeDescendants: workspace.readIncludeDescendants(),
        });
      }
    } catch {
      if (catalog === workspaceRef.current.info?.catalogPath) fail(t("pickList.collectionFailed"));
      return;
    }
    if (catalog !== workspaceRef.current.info?.catalogPath) return;
    if (!Array.isArray(items)) return fail(t("pickList.collectionFailed"));
    if (!items.length) return pushToast({ title: t("pickList.empty"), ttl: 3500 });
    return save(items, collection.name);
  }

  return api.can("fileSystem") ? { exportPickList, exportCollectionList } : {};
}
