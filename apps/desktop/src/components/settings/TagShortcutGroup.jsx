import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus, Search, Tag, X } from "lucide-react";
import api from "../../api";
import { tagLabel, useTagEdits } from "../annotation/tagStore";
import { allTags, tagMatches } from "../tagsPage";
import { tagKeyConflict } from "../../shortcuts/tagBindings";
import { formatKeys, shortcutOverrides, shortcutPlatform } from "../../shortcuts/store";
import { Button, TextInput } from "../../ui";
import { Group } from "./SettingsPrimitives";
import KeyCaps from "./KeyCaps";
import KeyRecorder from "./KeyRecorder";

function PickTag({ assigned, onPick, onCancel }) {
  const { t, i18n } = useTranslation("settings");
  const [query, setQuery] = useState("");
  const [tags, setTags] = useState(null);
  const edits = useTagEdits();
  // Only load the catalog's vocabulary when picking. This includes unused
  // tags, and never borrows an Inspector index from a previous catalog.
  useEffect(() => {
    let active = true;
    api.listTags({}).then((listed) => {
      if (active) setTags(allTags(listed));
    }).catch(() => { if (active) setTags(false); });
    return () => { active = false; };
  }, [edits]);

  const needle = query.trim().toLowerCase();
  const labelOf = (tag) => tagLabel(tag, i18n.language);
  const options = (tags || []).filter((entry) => !assigned.has(entry.tag) && tagMatches(entry, needle, labelOf))
    .map(({ tag, pinned, count, aliases }) => {
      const label = labelOf(tag);
      const exact = [tag, label, ...(aliases || [])].some((name) => name.toLowerCase() === needle);
      return { tag, label, pinned, count, exact };
    })
    .sort((a, b) => Number(b.exact) - Number(a.exact) || Number(b.pinned) - Number(a.pinned) || b.count - a.count);
  return (
    <div className="pb-3 pt-1">
      <div className="flex items-center gap-1">
        <TextInput
          size="lg"
          leading={<Search className="h-4 w-4" />}
          className="min-w-0 flex-1"
          autoFocus
          data-testid="shortcut-tag-search"
          placeholder={t("shortcuts.searchTag")}
          aria-label={t("shortcuts.searchTag")}
          value={query}
          onChange={setQuery}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === "Escape") { event.stopPropagation(); onCancel(); }
            if (event.key === "Enter" && options.length) { event.preventDefault(); onPick(options[0].tag); }
          }}
        />
        <Button onClick={onCancel} aria-label={t("close")} variant="icon" size="sm">
          <X className="h-4 w-4" />
        </Button>
      </div>
      <div className="mt-2 flex max-h-[130px] flex-wrap gap-1.5 overflow-y-auto">
        {options.slice(0, 40).map(({ tag, label }) => (
          <Button key={tag} data-shortcut-pick={tag} onClick={() => onPick(tag)}
            size="sm" className="max-w-full">
            <span className="truncate">{label}</span>
          </Button>
        ))}
        {tags === false && <span role="alert" className="text-[11px] text-error">{t("tags.loadFailed", { ns: "nav" })}</span>}
        {tags && !options.length && <span className="text-[11px] text-muted2">{t(tags.length ? "shortcuts.noMatchingTags" : "shortcuts.noTags")}</span>}
      </div>
    </div>
  );
}

export default function TagShortcutGroup({ shortcuts, actionName }) {
  const { t, i18n } = useTranslation("settings");
  const [picking, setPicking] = useState(false);
  const [recording, setRecording] = useState(null);
  const [notice, setNotice] = useState(null);
  const [pending, setPending] = useState(null);
  const { keys, assign } = shortcuts;
  const assigned = new Map(Array.from(keys, ([binding, tag]) => [tag, binding]));
  if (recording && !assigned.has(recording)) assigned.set(recording, null);
  if (pending?.binding) assigned.set(pending.tag, pending.binding);
  const labelOf = (tag) => tagLabel(tag, i18n.language);

  function problem(binding, tag) {
    const conflict = tagKeyConflict(binding, shortcutOverrides(), shortcutPlatform());
    if (conflict?.reserved) return t("shortcuts.problem.reserved", { keys: formatKeys(binding) });
    if (conflict?.action) return t("shortcuts.conflict", { keys: formatKeys(binding), actions: actionName(t, conflict.action) });
    const other = keys.get(binding);
    return other && other !== tag ? t("shortcuts.tagConflict", { tag: labelOf(other) }) : null;
  }

  async function save(tag, binding) {
    setRecording(null);
    setNotice(null);
    setPending({ tag, binding });
    try { await assign(tag, binding); } finally { setPending(null); }
  }

  function start(tag) {
    setPicking(false);
    setNotice(null);
    setRecording(tag);
  }

  return (
    <Group title={t("shortcuts.tagTitle")} scope={t("library.currentCatalog")} subtitle={t("shortcuts.tagHint")}>
      {[...assigned].map(([tag, binding]) => {
        const warning = binding && problem(binding, tag);
        return (
          <div key={tag} data-shortcut-tag={tag} className="border-b border-border/50 py-2">
            <div className="flex min-h-7 items-center gap-2.5">
              <Tag className="h-4 w-4 shrink-0 text-muted2" />
              <span className="min-w-0 flex-1 truncate text-[12px] text-text" title={tag}>{labelOf(tag)}</span>
              {pending?.tag === tag ? (
                <KeyCaps binding={binding} muted />
              ) : recording === tag ? (
                <KeyRecorder onCancel={() => setRecording(null)} onRecord={(key) => {
                  const message = problem(key, tag);
                  if (message) { setNotice(message); return; }
                  void save(tag, key);
                }} />
              ) : (
                <>
                  <button type="button" disabled={!!pending} title={t("shortcuts.change")} data-shortcut-key={binding} onClick={() => start(tag)}>
                    <KeyCaps binding={binding} muted={!!warning} />
                  </button>
                  <button type="button" aria-label={t("shortcuts.removeKey", { keys: formatKeys(binding) })}
                    disabled={!!pending}
                    onClick={() => void save(tag, null)}
                    className="rounded-full p-1 text-muted2 hover:bg-hover hover:text-text">
                    <X className="h-4 w-4" />
                  </button>
                </>
              )}
            </div>
            {(recording === tag ? notice : warning) && (
              <div role="alert" className="mt-1 text-right text-[11px] text-error">{recording === tag ? notice : warning}</div>
            )}
          </div>
        );
      })}
      {picking ? (
        <PickTag assigned={assigned} onPick={start} onCancel={() => setPicking(false)} />
      ) : (
        <Button size="sm" disabled={!!pending} data-testid="add-tag-shortcut" onClick={() => setPicking(true)}
          className="my-2 gap-1.5">
          <Plus className="h-4 w-4" />{t("shortcuts.chooseTag")}
        </Button>
      )}
    </Group>
  );
}
