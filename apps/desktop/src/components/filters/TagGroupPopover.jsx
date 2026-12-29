// The Tags facet: the library's tags by group, each group's most-used first
// (pinned on top) with "N more" for the rest, a search across every group,
// and a tick on a group's header for "any tag of this group" (`tag_group`).
// Several tags: any of them (default) / by group ((sunny OR cloudy) AND
// street) / all of them / none of them.

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, ChevronDown, Minus, Pin } from "lucide-react";
import Popover, { EmptyNote, MatchModes } from "./Popover";
import { toList, fromList, sameOption } from "./filterValues";
import { TextInput } from "../../ui";
import { groupLabel, tagLabel } from "../annotation/tagStore";
import { bucketByGroup, tagChipSummary } from "../tags/tagGroups";

// How many of a group's tags show before "N more".
const SHOWN_PER_GROUP = 8;

function Tick({ state }) {
  const Mark = state === "mixed" ? Minus : Check;
  return (
    <span className={["flex h-3 w-3 shrink-0 items-center justify-center rounded-[3px] border", state ? "border-accent/70 bg-accent/15" : "border-border"].join(" ")}>
      {state && <Mark aria-hidden="true" className="h-2.5 w-2.5 text-accent stroke-[1.5]" />}
    </span>
  );
}

function OptionRow({ on, label, count, pinned, muted, onClick, testValue }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      className={[
        "flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-[11px] hover:bg-hover",
        on ? "text-text" : "text-muted",
      ].join(" ")}
      onClick={onClick}
      data-facet-option={testValue}
      data-facet-count={count}
    >
      <span className="flex min-w-0 items-center gap-2">
        <Tick state={on} />
        <span className="truncate">{label}</span>
        {pinned && <Pin className="h-3 w-3 shrink-0 text-muted2" />}
        {muted && <span className="truncate text-[9.5px] text-muted2">{muted}</span>}
      </span>
      {count != null && <span className="shrink-0 text-[10px] tabular-nums text-muted2">{count}</span>}
    </button>
  );
}

export default function TagGroupPopover({
  value, groupValue, options, groups, ungroupedCount = 0,
  onSearch, onSelect, modes, mode, onMode, excluded, emptyNote,
}) {
  const { t, i18n } = useTranslation("nav");
  const [q, setQ] = useState("");
  const [remote, setRemote] = useState(null);
  // Groups whose whole list was asked for ("N more"), keyed by group id
  // ("ungrouped" for the ungrouped): the sidecar's answer per group.
  const [expanded, setExpanded] = useState({});
  const [loadFailed, setLoadFailed] = useState(false);
  const pending = useRef(0);
  const picked = toList(value);
  const pickedGroups = toList(groupValue);
  const labelOf = (tag) => tagLabel(tag, i18n.language);
  const groupById = new Map((groups || []).map((group) => [group.group_id, group]));
  const groupLabelOf = (id) => (id ? groupLabel(groupById.get(id), t) || String(id) : t("filter.ungrouped"));

  useEffect(() => {
    const term = q.trim();
    if (!term) { setRemote(null); return undefined; }
    let current = true;
    const timer = setTimeout(async () => {
      const rows = await onSearch(term).catch(() => []);
      if (current) setRemote(rows);
    }, 200);
    return () => { current = false; clearTimeout(timer); };
  }, [q, onSearch]);

  useEffect(() => () => { pending.current++; }, [value, groupValue, mode]);
  const names = new Set(picked.map((v) => String(v).toLowerCase()));
  const explicit = (opt) => names.has(opt.value.toLowerCase());
  const isPicked = (opt) => pickedGroups.includes(opt.group_id) || explicit(opt);
  function select(tags, ids, match = mode) {
    pending.current++;
    setLoadFailed(false);
    onSelect(fromList(tags), fromList(ids), match);
  }

  function toggleGroup(id, items, state) {
    const members = new Set(items.map((o) => o.value.toLowerCase()));
    const other = picked.filter((tag) => !members.has(tag.toLowerCase()));
    select(other, state === true ? pickedGroups.filter((g) => g !== id) : [...pickedGroups, id]);
  }

  async function toggle(opt) {
    const { group_id: id, value: tag } = opt;
    if (!pickedGroups.includes(id)) {
      select(explicit(opt) ? picked.filter((v) => !sameOption(v, tag)) : [...picked, tag], pickedGroups);
      return;
    }
    // A list of groups means OR, but tag + tag_group means AND. When
    // splitting a group-only selection, keep the other groups as alternatives.
    const request = ++pending.current;
    const split = picked.length ? [id] : pickedGroups;
    const keep = picked.filter((v) => !sameOption(v, tag));
    for (const groupId of split) {
      // Search results and the initial page can both omit siblings.
      let members = options.filter((o) => o.group_id === groupId);
      const total = groupById.get(groupId)?.shown_count ?? members.length;
      if (members.length < total) {
        members = await onSearch("", groupId, total).catch(() => null);
        if (request !== pending.current) return;
        if (!members || members.length < total) { setLoadFailed(true); return; }
      }
      for (const member of members) {
        if (!explicit(member) && !sameOption(member.value, tag)) keep.push(member.value);
      }
    }
    // A separate tag alongside one group still narrows that group.
    const match = picked.length === 1 && pickedGroups.length === 1 && mode === "include" ? "by_group" : mode;
    select(keep, pickedGroups.filter((g) => !split.includes(g)), match);
  }

  async function expandGroup(id, total) {
    try {
      const rows = await onSearch("", id, total);
      setLoadFailed(false);
      setExpanded((current) => ({ ...current, [id]: rows || [] }));
    } catch {
      setLoadFailed(true);
    }
  }

  // Counts follow the other filters, so a picked tag can drop out of the list;
  // it stays, at 0, as the row to untick.
  const listed = [...(options || [])];
  const listedNames = new Set(listed.map((o) => o.value.toLowerCase()));
  for (const tag of picked) {
    if (!listedNames.has(tag.toLowerCase())) listed.push({ value: tag, count: 0, group_id: undefined, pinned: false });
  }
  const buckets = bucketByGroup(listed, groups, (option) => option.group_id);
  const activeCount = picked.length + pickedGroups.length;
  const summary = tagChipSummary({ tags: picked, groups: pickedGroups, labelOf, groupLabelOf, t });
  const chipSummary = excluded && summary ? t("filter.excludedTag", { value: summary }) : summary;

  const searching = q.trim().length > 0;

  return (
    <Popover label={t("filter.tag")} active={activeCount > 0} summary={chipSummary} width={260} excluded={excluded && activeCount > 0}>
      <TextInput autoFocus value={q} onChange={setQ} placeholder={t("filter.searchPlaceholder", { label: t("filter.tag") })} className="mb-1.5 w-full" data-testid="tag-facet-search" />
      {onMode && modes?.length > 1 && picked.length > 0 && <MatchModes modes={modes} mode={mode} onMode={onMode} />}
      <div className="popover-scroll -mr-2 max-h-[320px] overflow-y-auto pr-1" data-tag-facet="true">
        <button
          type="button"
          className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-[11px] text-muted hover:bg-hover hover:text-text"
          onClick={() => select([], [])}
        >
          <span className="flex h-3 w-3 items-center justify-center">{activeCount === 0 && <Check className="h-3 w-3 text-accent" />}</span>
          {t("filter.any", { label: t("filter.tag") })}
        </button>
        {loadFailed && <p role="alert" className="px-2 text-[11px] text-error">{t("filter.tagGroupLoadFailed")}</p>}
        {!searching && options.length === 0 && picked.length === 0 && pickedGroups.length === 0 && <EmptyNote>{emptyNote}</EmptyNote>}

        {searching ? (
          (remote || []).map((opt) => (
            <OptionRow
              key={opt.value}
              on={isPicked(opt)}
              label={labelOf(opt.value)}
              muted={groupLabelOf(opt.group_id)}
              count={opt.count}
              pinned={opt.pinned}
              onClick={() => toggle(opt)}
              testValue={opt.value}
            />
          ))
        ) : (
          buckets.map(({ group, items }) => {
            const id = group?.group_id ?? "ungrouped";
            const info = group ? groupById.get(group.group_id) : null;
            const total = group ? (info?.shown_count ?? items.length) : ungroupedCount || items.length;
            const full = expanded[id];
            const rows = full || items.slice(0, SHOWN_PER_GROUP);
            const more = full ? 0 : total - rows.length;
            const checked = items.filter(explicit).length;
            const all = pickedGroups.includes(id) || (total > 0 && checked === total);
            const groupOn = !all && checked > 0 ? "mixed" : all;
            return (
              <div key={id} className="mt-1" data-tag-facet-group={id}>
                <div className="flex items-center text-[12px] font-semibold text-text">
                  {group ? (
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={groupOn}
                      title={t("filter.anyInGroup")}
                      data-tag-group-option={group.group_id}
                      className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-hover"
                      onClick={() => toggleGroup(id, items, groupOn)}
                    >
                      <Tick state={groupOn} />
                      <span className="min-w-0 flex-1 truncate">{groupLabelOf(id)}</span>
                      {info?.asset_count != null && <span className="shrink-0 text-[10px] font-normal tabular-nums text-muted2">{info.asset_count}</span>}
                    </button>
                  ) : (
                    <span className="flex-1 truncate px-2 py-1">{t("filter.ungrouped")}</span>
                  )}
                </div>
                <div className="pl-5">
                  {rows.map((opt) => (
                    <OptionRow
                      key={opt.value}
                      on={isPicked(opt)}
                      label={labelOf(opt.value)}
                      count={opt.count}
                      pinned={opt.pinned}
                      onClick={() => toggle(opt)}
                      testValue={opt.value}
                    />
                  ))}
                  {more > 0 && (
                    <button
                      type="button"
                      data-tag-facet-more={id}
                      className="flex w-full items-center gap-1 rounded-md px-2 py-0.5 text-left text-[10px] text-muted2 hover:text-text"
                      onClick={() => void expandGroup(id, total)}
                    >
                      <ChevronDown className="h-3 w-3" />
                      {t("filter.tagMore", { count: more })}
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </Popover>
  );
}
