import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import api from "../api";
import { eventBinding, normalizeBinding } from "../../shared/shortcuts.mjs";
import { shortcutOverrides, shortcutPlatform } from "../shortcuts/store";
import { tagKeyConflict } from "../shortcuts/tagBindings";
import { tagLabel, useTagEdits } from "../components/annotation/tagStore";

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
  const request = useRef(0);
  const keys = saved && saved.catalogPath === catalogPath && saved.edits === edits ? saved.keys : EMPTY;

  useEffect(() => {
    if (!enabled) return undefined;
    const id = ++request.current;
    let active = true;
    api.tagShortcuts({ catalogPath }).then((raw) => {
      if (active && id === request.current) setSaved({ catalogPath, edits, keys: readKeys(raw) });
    }).catch(() => {
      if (active && id === request.current) pushToast({ title: t("tagShortcut.loadFailed"), tone: "error" });
    });
    return () => { active = false; };
  }, [enabled, catalogPath, edits, pushToast, t]);

  async function assign(tag, binding) {
    const id = ++request.current;
    try {
      const raw = await api.tagShortcuts({ catalogPath, tag, binding });
      if (id === request.current && raw) setSaved({ catalogPath, edits, keys: readKeys(raw) });
    } catch {
      if (id === request.current) pushToast({ title: t("tagShortcut.saveFailed"), tone: "error" });
    }
  }

  async function write(tag, binding, ids, undoAt) {
    try {
      const result = await apply({ catalogPath, tag, binding, assetIds: ids, undoAt });
      if (!result) return; // another catalog
      if (result.stale) {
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
