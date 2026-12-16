import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import api from "../api";
import { eventBinding, normalizeBinding } from "../../shared/shortcuts.mjs";
import { shortcutOverrides, shortcutPlatform } from "../shortcuts/store";
import { tagKeyConflict } from "../shortcuts/tagBindings";
import { invalidateTagGroups, tagLabel, useTagEdits } from "../components/annotation/tagStore";

const EMPTY = new Map();
function readKeys(raw) {
  return new Map(Object.entries(raw || {}).filter(([key, tag]) =>
    normalizeBinding(key) === key && typeof tag === "string" && tag));
}

export default function useTagShortcuts(catalogPath, apply, pushToast) {
  const { t, i18n } = useTranslation("app");
  const enabled = catalogPath && api.has("tagShortcuts");
  const edits = useTagEdits();
  const [saved, setSaved] = useState(null);
  // A refresh caused by a catalog edit must see an in-flight assignment.
  const queue = useRef(Promise.resolve());
  const request = useCallback((change) => {
    const next = queue.current.then(() => api.tagShortcuts({ catalogPath, ...change }));
    queue.current = next.catch(() => {});
    return next;
  }, [catalogPath]);
  const loadFailed = useEffectEvent(() => pushToast({ title: t("tagShortcut.loadFailed"), tone: "error" }));
  const keys = saved && saved.catalogPath === catalogPath && saved.edits === edits ? saved.keys : EMPTY;

  useEffect(() => {
    if (!enabled) return undefined;
    let active = true;
    request().then((raw) => {
      if (active && raw) setSaved({ catalogPath, edits, keys: readKeys(raw) });
    }).catch(() => { if (active) loadFailed(); });
    return () => { active = false; };
  }, [enabled, catalogPath, edits, request]);

  async function assign(tag, binding) {
    try {
      const raw = await request({ tag, binding });
      if (raw) setSaved({ catalogPath, edits, keys: readKeys(raw) });
    } catch {
      pushToast({ title: t("tagShortcut.saveFailed"), tone: "error" });
    }
  }

  async function write(tag, binding, ids, undoAt) {
    try {
      const result = await apply({ catalogPath, tag, binding, assetIds: ids, undoAt });
      if (!result) return; // another catalog
      if (result.stale) {
        invalidateTagGroups();
        pushToast({ title: t("tagShortcut.changed"), ttl: 3500 });
        return;
      }
      if (undoAt) return;
      const name = tagLabel(tag, i18n.language);
      if (!result.count) {
        pushToast({ title: t("tagShortcut.already", { tag: name }), ttl: 3000 });
        return;
      }
      pushToast({
        title: t("tagShortcut.added", { tag: name, count: result.count }),
        ttl: 8000,
        actions: [{
          label: t("undo"),
          onClick: () => void write(tag, binding, result.asset_ids, result.created_at),
        }],
      });
    } catch {
      pushToast({ title: t(undoAt ? "batchTags.removeFailed" : "batchTags.failed"), tone: "error" });
    }
  }

  function handleKey(event, targetIds) {
    if (!keys.size || event.isComposing || event.keyCode === 229) return false;
    const platform = shortcutPlatform();
    const binding = eventBinding(event, platform);
    const tag = keys.get(binding);
    if (!tag || tagKeyConflict(binding, shortcutOverrides(), platform)) return false;
    const ids = targetIds();
    if (!ids.length) return false;
    if (!event.repeat) void write(tag, binding, ids);
    return true;
  }

  return enabled ? { keys, assign, handleKey } : null;
}
