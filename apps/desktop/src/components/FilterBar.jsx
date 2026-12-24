import { formatLabel } from "../../shared/formats.mjs";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import api from "../api";
import { useTranslation } from "react-i18next";
import { X, Map as MapIcon, Split, CircleMinus, ListChecks, FileX } from "lucide-react";
import { activeFilterCount, isEmptyValue } from "../hooks/workspaceLogic";
import { usePref } from "../hooks/usePref";
import { ACTION_CHIP } from "./filters/Popover";
import { setOrDelete, toList, fromList } from "./filters/filterValues";
import TextContainsPopover from "./filters/TextContainsPopover";
import ListPopover from "./filters/ListPopover";
import TagGroupPopover from "./filters/TagGroupPopover";
import { tagMatchMode, tagMatchModes } from "./tags/tagGroups";
import SizePopover from "./filters/SizePopover";
import RangePopover, { rangeOffers } from "./filters/RangePopover";
import DateRangePopover from "./filters/DateRangePopover";
import PersonFilterPopover from "./filters/PersonFilterPopover";
import RatingFilter from "./filters/RatingFilter";
import { OrientationFilter, FlagFilter } from "./filters/OrientationFlagFilters";
import SmartCollectionControls from "./filters/SmartCollectionControls";
import ColorPopover from "./filters/ColorPopover";
import FacetChooser, { FACET_SLOTS } from "./filters/FacetChooser";
import { barOrder, checkShown, moveShown, shownFromHidden, toggleShown } from "./filters/barLayout";
import useChipDrag from "./filters/useChipDrag";
import { adoptLegacyPref, readPref } from "../utils/prefs";

// Collapsible facet filter bar under the Toolbar. Reads options/ranges from
// `facetValues` and emits a structured `filters` object matching the sidecar's
// browse-exports --filters. The popovers live in ./filters.

// The words a yes / no facet's value may be stored as (db/facets.py has_raw_value).
const YES_WORDS = new Set(["true", "yes", "1", "with"]);
const NO_WORDS = new Set(["false", "no", "0", "without"]);

// How mainland Chinese apps word these three in their own country/region
// pickers; the platform's names are either formal (中国香港特别行政区) or,
// for TW, just the island's name.
const ZH_REGION_LABELS = { TW: "中国台湾", HK: "中国香港", MO: "中国澳门" };

// The facets on the bar, in the user's order (filters/barLayout.js). Until
// 2026-11 the bar kept the hidden ones instead, everything else on: that
// choice is read once to start the list, and the list is written only when
// the user changes it, so an untouched bar follows the app's default.
const SHOWN_FACETS_PREF = "filterBar.shown";
const HIDDEN_FACETS_PREF = "filterBar.hidden";
// The hidden set lived under a bare localStorage key until 2026-10; carried over once.
adoptLegacyPref("afterframe.filterBar.hidden", HIDDEN_FACETS_PREF, JSON.parse);

const SLOT_IDS = new Set(FACET_SLOTS.map((slot) => slot.id));
const checkHiddenFacets = (value) => (Array.isArray(value) ? value.filter((id) => SLOT_IDS.has(id)) : undefined);
const slotById = new Map(FACET_SLOTS.map((slot) => [slot.id, slot]));
const capable = (id) => {
  const slot = slotById.get(id);
  return !!slot && (!slot.capability || api.can(slot.capability));
};

// `embedded`: one group inside the condition-groups dialog. It starts with
// only its active facets showing ("Add condition" reveals the rest), keeps no
// preferences, and has no actions, map chip or groups of its own.
// `searching`: the toolbar's search box narrows the view too, so Clear counts
// it as one more condition and `onClear` empties it along with the filters.
export default function FilterBar({ facetValues, facetsReady = true, filters, onChange, searching = false, onClear, personGroup, onPersonGroup, facetScope, smart, folders = [], onEditGroups, onEditNames, embedded = false }) {
  const { t, i18n } = useTranslation("nav");
  const f = filters || {};
  const cameras = facetValues?.cameras || [];
  const lenses = facetValues?.lenses || [];
  const tags = facetValues?.tags || [];
  const extensions = facetValues?.extensions || [];
  const locationSources = facetValues?.location_sources || [];
  // With / without a bound RAW file; empty until the catalog has any pairing.
  const rawOptions = facetValues?.has_raw || [];
  // Missing from disk / on disk; empty while nothing is missing.
  const missingOptions = facetValues?.missing || [];
  // What the missing facet asks: the files that are gone ("missing"), or,
  // only from a rule an agent wrote, the ones still there ("onDisk").
  const missingAsked = (() => {
    const wanted = new Set(toList(f.missing).map((value) => {
      const word = String(value).trim().toLowerCase();
      return YES_WORDS.has(word) ? true : NO_WORDS.has(word) ? false : null;
    }).filter((value) => value !== null));
    if (wanted.size !== 1) return null;
    return wanted.has(true) ? "missing" : "onDisk";
  })();
  const countries = facetValues?.countries || [];
  const cities = facetValues?.cities || [];
  // Places are stored by their canonical value (ISO code, English city name)
  // and shown in the interface language.
  const chinese = String(i18n.language || "").toLowerCase().startsWith("zh");
  const regionNames = useMemo(() => {
    try { return new Intl.DisplayNames([chinese ? "zh-CN" : "en"], { type: "region" }); } catch { return null; }
  }, [chinese]);
  // The everyday name (中国, 韩国) comes from the platform's region names,
  // which also settle how territories are worded (中国香港特别行政区); the
  // gazetteer's formal label (中华人民共和国) is the fallback. The chip is
  // "Country/Region" for the same reason: ISO 3166 lists both.
  const countryLabel = (value, option) => {
    if (chinese && ZH_REGION_LABELS[value]) return ZH_REGION_LABELS[value];
    let standard;
    try { standard = regionNames?.of(String(value)); } catch { standard = undefined; }
    if (standard && standard !== value) return standard;
    const known = option || countries.find((c) => c.value === value);
    const fromCatalog = known && (chinese ? known.label_zh : known.label_en);
    return fromCatalog || String(value);
  };
  const cityLabel = (value, option) => {
    const known = option || cities.find((c) => c.value === value);
    return (chinese && known?.label_zh) || String(value);
  };
  // Folders nest: the chip and the list say where a folder sits ("Trips / Japan").
  const folderLabel = (value) => {
    const folder = folders.find((c) => c.collection_id === value);
    return folder?.path || folder?.name || String(value);
  };
  const activeCount = activeFilterCount(f);
  const clearCount = activeCount + (searching && !embedded ? 1 : 0);
  // A client's list of picks, applied from "Find by List…" (FindByListDialog).
  const names = toList(f.name_contains);

  const slotActive = (id) => slotById.get(id).keys.some((key) => !isEmptyValue(f[key]));
  // The main bar's list is remembered; a group's dialog (embedded) starts with
  // only its active facets and keeps its own list for the dialog.
  const [rememberedShown, setRememberedShown] = usePref(SHOWN_FACETS_PREF, null, checkShown);
  const [dialogShown, setDialogShown] = useState(() => (embedded ? FACET_SLOTS.map((slot) => slot.id).filter(slotActive) : []));
  const shown = embedded ? dialogShown : (rememberedShown ?? shownFromHidden(readPref(HIDDEN_FACETS_PREF, undefined, checkHiddenFacets)));
  const setShown = embedded ? setDialogShown : setRememberedShown;
  const toggleFacet = (id) => setShown(toggleShown(shown, id));
  const activeIds = FACET_SLOTS.map((slot) => slot.id).filter(slotActive);
  const order = barOrder(shown, activeIds);
  // A group in the dialog must not change which person the main bar shows.
  const [ownPerson, setOwnPerson] = useState(null);
  const shownPerson = embedded ? ownPerson : personGroup;
  const pickPerson = embedded ? setOwnPerson : onPersonGroup;

  // `exclude` flips the facets it names (db/facets.py); the values stay put.
  const excludedFacets = toList(f.exclude);
  const NamesIcon = excludedFacets.includes("name_contains") ? CircleMinus : ListChecks;
  const withExcluded = (next, facet, on) => {
    const rest = toList(next.exclude).filter((name) => name !== facet);
    return setOrDelete(next, "exclude", fromList(on ? [...rest, facet] : rest));
  };
  // Emptying a facet also takes it out of `exclude`: with nothing to flip it
  // would only linger in a saved rule.
  const setFacet = (key, facet, value) => {
    const next = setOrDelete(f, key, value);
    return isEmptyValue(value) ? withExcluded(next, facet, false) : next;
  };
  const exclusion = (facet) => ({
    modes: ["include", "exclude"],
    mode: excludedFacets.includes(facet) ? "exclude" : "include",
    onMode: (mode) => onChange(withExcluded(f, facet, mode === "exclude")),
  });
  const tagCount = toList(f.tag).length;
  const tagModes = tagMatchModes(tagCount);
  const tagMode = tagMatchMode({ excluded: excludedFacets.includes(tagCount ? "tag" : "tag_group"), tagMatch: f.tag_match, pickedCount: tagCount });
  // One gesture can replace a whole group with its remaining members. Apply
  // both parts together so a second update cannot restore the old filter.
  const selectTags = (tags, groups, mode = tagMode) => {
    let next = setOrDelete(setOrDelete(f, "tag", tags), "tag_group", groups);
    next = setOrDelete(next, "tag_match", Array.isArray(tags) && (mode === "all" || mode === "by_group") ? mode : undefined);
    next = withExcluded(next, "tag", mode === "exclude" && !isEmptyValue(tags));
    onChange(withExcluded(next, "tag_group", mode === "exclude" && !isEmptyValue(groups)));
  };
  // Whether a facet has anything to offer in this view; the ones not listed
  // always do. One with nothing is left off the bar unless it is filtering:
  // counts follow the other filters, so its options can run out while its
  // own pick is still in force, and that pick must stay reachable.
  const offers = {
    missing: missingOptions.length > 0,
    camera: cameras.length > 0,
    lens: lenses.length > 0,
    tag: tags.length > 0,
    extension: extensions.length > 0,
    location_source: locationSources.length > 0,
    country: countries.length > 0,
    city: cities.length > 0,
    color: (facetValues?.colors_analyzed || 0) > 0,
    has_raw: rawOptions.length > 0,
    annotated: (facetValues?.annotated || []).length > 0,
    in_collection: folders.length > 0,
    iso: rangeOffers(facetValues?.iso),
    aperture: rangeOffers(facetValues?.aperture),
    focal: rangeOffers(facetValues?.focal),
  };
  const offered = (id) => offers[id] ?? true;
  // A ticked facet is on the bar whether or not the view offers it anything
  // (what you tick is what you see); "Add filter" marks the ones with nothing
  // here as None here, and the chip's panel says why. Not while the counts
  // are still coming.
  const unavailable = facetsReady ? FACET_SLOTS.map((slot) => slot.id).filter((id) => !offered(id) && !slotActive(id)) : [];
  const emptyNote = (id) => (facetsReady && !offered(id)
    ? t(`filter.unavailable.${id}`, { defaultValue: t("filter.unavailable.default", { label: slotLabel(id) }) })
    : undefined);
  const slotLabel = (id) => ({
    dimensions: t("filter.size.dimensions"), aspect_ratio: t("filter.size.aspect_ratio"), file_size: t("filter.size.file_size"),
    asset_type: t("filter.mediaType.label"),
    camera: t("filter.camera"), lens: t("filter.lens"), tag: t("filter.tag"), extension: t("filter.format"),
    location_source: t("filter.locationSource.label"), country: t("filter.country"), city: t("filter.city"),
    text: t("filter.textContains"), color: t("filter.color"), annotated: t("filter.annotated"), has_raw: t("filter.hasRaw.label"), missing: t("filter.missing.label"),
    person_group: t("filter.person"), in_collection: t("filter.folder"), iso: t("filter.iso"), aperture: t("filter.aperture"),
    focal: t("filter.focal"), date: t("filter.date"), rating: t("filter.rating"), flag: t("filter.flag"), orientation: t("filter.orientation.label"),
  })[id];

  const scrollRef = useRef(null);
  // The user's own chips can be dragged along the main bar to reorder them;
  // the ones there only because they are filtering cannot.
  const draggable = embedded ? [] : order.filter((id) => shown.includes(id) && capable(id));
  const lastDraggable = draggable[draggable.length - 1];
  const drag = useChipDrag({ ids: draggable, rowRef: scrollRef, enabled: !embedded, onMove: (id, beforeId) => setShown(moveShown(shown, id, beforeId)) });
  const [moreRight, setMoreRight] = useState(false);
  const measureMore = () => {
    const el = scrollRef.current;
    if (el) setMoreRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
  };
  // Re-measure when the row's width changes (window resize, the actions
  // appearing beside it) or its contents do (a chip added or removed).
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return undefined;
    measureMore();
    const observer = new ResizeObserver(measureMore);
    observer.observe(el);
    for (const child of el.children) observer.observe(child);
    return () => observer.disconnect();
  }, [activeCount, f.geo?.label, shown]);


  // One facet's control on the bar.
  const slotNode = (id) => {
    switch (id) {
      // Missing files: one switch, since "the files still there" is not a
      // question anyone asks. Switching it on checks the whole library first
      // (the sidecar, for any browse that asks for it). A rule asking for
      // files on disk shows as such, and the switch takes it off.
      case "missing": return (
        <button
          type="button"
          data-testid="filter-missing"
          aria-pressed={!!missingAsked}
          data-filter-active={missingAsked ? "true" : undefined}
          onClick={() => onChange(setFacet("missing", "missing", missingAsked || !isEmptyValue(f.missing) ? undefined : true))}
          className={[
            "flex h-6 items-center gap-1 rounded-md border px-2 text-[11px] transition-colors",
            missingAsked ? "border-accent/50 bg-accent/10 text-text" : "border-border/70 bg-app text-muted hover:border-border hover:text-text",
          ].join(" ")}
        >
          <FileX className="h-3 w-3" />
          {missingAsked === "onDisk" ? t("filter.missing.false") : t("filter.missing.label")}
        </button>
      );
      case "camera": return <ListPopover label={t("filter.camera")} value={f.camera} options={cameras} emptyNote={emptyNote("camera")} {...exclusion("camera")} onSelect={(v) => onChange(setFacet("camera", "camera", v))} />;
      case "lens": return <ListPopover label={t("filter.lens")} value={f.lens} options={lenses} emptyNote={emptyNote("lens")} {...exclusion("lens")} onSelect={(v) => onChange(setFacet("lens", "lens", v))} />;
      case "tag": return (
        <TagGroupPopover
          value={f.tag}
          groupValue={f.tag_group}
          options={tags}
          groups={facetValues?.tag_groups || []}
          ungroupedCount={facetValues?.ungrouped_tag_count || 0}
          emptyNote={emptyNote("tag")}
          onSearch={(q, group, limit = 60) => api.searchFacet({ field: "tag", q, group, limit, ...(facetScope || {}) })}
          onSelect={selectTags}
          modes={tagModes}
          mode={tagMode}
          onMode={(mode) => selectTags(f.tag, f.tag_group, mode)}
          excluded={tagMode === "exclude"}
        />
      );
      case "asset_type": return (
        <ListPopover
          label={t("filter.mediaType.label")}
          value={f.asset_type}
          options={["image", "raw", "video", "audio"].map((value) => ({ value }))}
          labelOf={(value) => t(`filter.mediaType.${value}`)}
          {...exclusion("asset_type")}
          onSelect={(v) => onChange(setFacet("asset_type", "asset_type", v))}
        />
      );
      case "extension": return (
        <ListPopover
          label={t("filter.format")}
          value={f.extension}
          // Families ("jpeg", "heif"), labelled by the registry; a rule saved by
          // an agent, or before the families, may name one extension ("jpg").
          options={extensions.map((e) => ({ value: e.value, label: e.label, count: e.count }))}
          labelOf={(value, opt) => opt?.label || formatLabel(value)}
          emptyNote={emptyNote("extension")}
          {...exclusion("extension")}
          onSelect={(v) => onChange(setFacet("extension", "extension", v))}
        />
      );
      case "dimensions":
      case "aspect_ratio":
      case "file_size":
        return <SizePopover id={id} label={slotLabel(id)} filters={f} onChange={onChange} />;
      case "orientation": return <OrientationFilter filters={f} onChange={onChange} />;
      case "location_source": return (
        <ListPopover
          label={t("filter.locationSource.label")}
          value={f.location_source}
          options={locationSources}
          labelOf={(value) => t(`filter.locationSource.${value}`, { defaultValue: String(value) })}
          emptyNote={emptyNote("location_source")}
          {...exclusion("location_source")}
          onSelect={(v) => onChange(setFacet("location_source", "location_source", v))}
        />
      );
      case "country": return (
        <ListPopover
          label={t("filter.country")}
          value={f.country}
          options={countries}
          searchable
          labelOf={countryLabel}
          emptyNote={emptyNote("country")}
          {...exclusion("country")}
          onSelect={(v) => onChange(setFacet("country", "country", v))}
        />
      );
      case "city": return (
        <ListPopover
          label={t("filter.city")}
          value={f.city}
          options={cities}
          onSearch={(q) => api.searchFacet({ field: "city", q, limit: 60, ...(facetScope || {}) })}
          labelOf={cityLabel}
          emptyNote={emptyNote("city")}
          {...exclusion("city")}
          onSelect={(v) => onChange(setFacet("city", "city", v))}
        />
      );
      case "text": return <TextContainsPopover filters={f} onChange={onChange} />;
      // Colours come from the catch-up job that runs on open.
      case "color": return <ColorPopover filters={f} onChange={onChange} emptyNote={emptyNote("color")} />;
      // Has an AI annotation or not: two rows, both ticked is no condition.
      case "annotated": return (
        <ListPopover
          label={t("filter.annotated")}
          value={f.annotated}
          options={facetValues?.annotated || []}
          labelOf={(value) => t(`filter.annotatedValue.${value}`, { defaultValue: String(value) })}
          anyLabel={t("filter.anyValue")}
          emptyNote={emptyNote("annotated")}
          onSelect={(v) => onChange(setFacet("annotated", "annotated", v))}
        />
      );
      case "has_raw": return (
        <ListPopover
          label={t("filter.hasRaw.label")}
          value={f.has_raw}
          options={rawOptions}
          labelOf={(value) => t(`filter.hasRaw.${value}`, { defaultValue: String(value) })}
          anyLabel={t("filter.anyValue")}
          emptyNote={emptyNote("has_raw")}
          onSelect={(v) => onChange(setFacet("has_raw", "has_raw", v))}
        />
      );
      case "person_group": return (
        <PersonFilterPopover
          value={f.person_group}
          personGroup={shownPerson}
          {...exclusion("person_group")}
          people={f.people}
          pets={f.pets}
          faceOptions={facetValues?.people || []}
          petOptions={facetValues?.pets || []}
          onPeople={(v) => onChange(setOrDelete(f, "people", v))}
          onPets={(v) => onChange(setOrDelete(f, "pets", v))}
          onClear={() => {
            pickPerson?.(null);
            onChange(setOrDelete(setOrDelete(setFacet("person_group", "person_group", undefined), "people", undefined), "pets", undefined));
          }}
          onSelect={(group) => {
            pickPerson?.(group || null);
            onChange(setFacet("person_group", "person_group", group?.group_id));
          }}
        />
      );
      case "in_collection": return (
        <ListPopover
          label={t("filter.folder")}
          value={f.in_collection}
          options={folders.map((c) => ({ value: c.collection_id }))}
          searchable
          labelOf={folderLabel}
          emptyNote={emptyNote("in_collection")}
          {...exclusion("in_collection")}
          excludeKey="filter.excludedFolder"
          onSelect={(v) => onChange(setFacet("in_collection", "in_collection", v))}
        />
      );
      case "iso": return <RangePopover label={t("filter.iso")} bounds={facetValues?.iso} step={50} minKey="iso_min" maxKey="iso_max" filters={f} onChange={onChange} emptyNote={emptyNote("iso")} />;
      case "aperture": return <RangePopover label={t("filter.aperture")} bounds={facetValues?.aperture} step={0.1} minKey="aperture_min" maxKey="aperture_max" filters={f} onChange={onChange} prefix="ƒ/" decimals={1} emptyNote={emptyNote("aperture")} />;
      case "focal": return <RangePopover label={t("filter.focal")} bounds={facetValues?.focal} step={1} minKey="focal_min" maxKey="focal_max" filters={f} onChange={onChange} suffix="mm" emptyNote={emptyNote("focal")} />;
      case "date": return <DateRangePopover captureRange={facetValues?.capture_time} filters={f} onChange={onChange} />;
      case "rating": return <RatingFilter filters={f} onChange={onChange} />;
      case "flag": return <FlagFilter filters={f} onChange={onChange} />;
      default: return null;
    }
  };

  return (
    // Two parts: the facets scroll sideways when they do not fit; the actions
    // on what is filtered (Clear, save / update a smart collection) stay put
    // at the right edge, so they are never scrolled out of reach.
    <div
      data-filter-bar={embedded ? undefined : "true"}
      data-filter-group={embedded ? "true" : undefined}
      data-facets-ready={facetsReady ? "true" : "false"}
      className={embedded ? "flex flex-wrap items-center gap-1.5" : "flex flex-wrap items-center gap-1.5 border-b border-border/60 bg-chrome/60 px-2 py-1.5"}
    >
      <div
        ref={scrollRef}
        data-filter-scroll="true"
        // The right-edge fade is a "more this way" hint, so it is only on
        // while there IS more: at the end of the row it would just dim the
        // last facet.
        data-more={moreRight ? "true" : undefined}
        onScroll={measureMore}
        onFocus={(event) => {
          // Tab can stop on a partly visible label under the edge fade. Leave
          // pointer clicks and focus in portaled dropdowns where they are.
          const target = event.target;
          if (!embedded && event.currentTarget.contains(target) && target.matches(":focus-visible")) {
            target.scrollIntoView({ block: "nearest", inline: "nearest" });
          }
        }}
        className={`${embedded ? "" : "filter-bar-scroll "}flex min-w-0 flex-1 flex-wrap items-center gap-1.5`}
        // The skin lays the facets out as one sideways-scrolling row. Trackpads
        // scroll it natively; a mouse wheel only has a vertical axis, so map
        // that onto the row when it overflows.
        onWheel={(event) => {
          const el = event.currentTarget;
          // An open dropdown is portaled to <body>, but React still bubbles
          // its wheel events here: scrolling a list must not move the row.
          if (!el.contains(event.target)) return;
          if (el.scrollWidth <= el.clientWidth || event.deltaX !== 0 || event.deltaY === 0) return;
          el.scrollLeft += event.deltaY;
        }}
      >
      {/* A client's list of picks, on the bar only while it narrows the grid
          and first in the row, where it cannot scroll out of sight: the list
          is made in "Find by List…", which the chip opens again; the cross
          takes it off. */}
      {names.length > 0 && (
        <span
          className="flex h-6 shrink-0 items-center rounded-md border border-accent/50 bg-accent/10 text-[11px] text-text"
          data-testid="name-filter-chip"
          data-filter-active="true"
          data-excluded={excludedFacets.includes("name_contains") ? "true" : undefined}
        >
          <button
            type="button"
            onClick={onEditNames}
            disabled={!onEditNames}
            title={names.join(", ")}
            className="flex h-full items-center gap-1 pl-2 pr-1 disabled:cursor-default"
          >
            <NamesIcon aria-hidden="true" className="h-3 w-3 shrink-0" />
            <span className="max-w-[160px] truncate tabular-nums">
              {names.length > 1 ? t("filter.pickedMore", { first: names[0], count: names.length - 1 }) : names[0]}
            </span>
          </button>
          <button
            type="button"
            aria-label={t("filter.clearFileNames")}
            title={t("filter.clearFileNames")}
            onClick={() => onChange(setFacet("name_contains", "name_contains", undefined))}
            className="flex h-full items-center pl-0.5 pr-1.5 text-muted2 hover:text-text"
            data-testid="name-filter-clear"
          >
            <X className="h-2.5 w-2.5" />
          </button>
        </span>
      )}
      {order.filter(capable).map((id) => {
        const dragging = drag.draggingId === id;
        const dropBefore = drag.beforeId === id && !dragging;
        const dropAfter = drag.draggingId && drag.beforeId == null && id === lastDraggable && !dragging;
        return (
          <span
            key={id}
            className="flex shrink-0 rounded-md"
            style={{
              opacity: dragging ? 0.5 : undefined,
              boxShadow: dropBefore ? "-4px 0 0 -1px rgb(var(--accent-color))" : dropAfter ? "4px 0 0 -1px rgb(var(--accent-color))" : undefined,
            }}
            {...drag.bind(id)}
          >
            {slotNode(id)}
          </span>
        );
      })}

      {/* Location chip — created by moving the map, removable here. Removing
          it only drops filters.geo; the map drawer stays open. */}
      {f.geo && !embedded && (
        <button
          type="button"
          data-testid="geo-filter-chip"
          data-filter-active="true"
          onClick={() => onChange(setOrDelete(f, "geo", undefined))}
          className="flex h-6 items-center gap-1 rounded-md border border-accent/50 bg-accent/10 px-2 text-[11px] text-text transition-colors hover:border-accent"
          title={t("filter.mapAreaRemove")}
        >
          <MapIcon className="h-3 w-3" />
          {f.geo.label || (f.geo.mode === "place" && f.geo.place_id ? f.geo.place_id : t("filter.mapArea"))}
          <X className="h-2.5 w-2.5 text-muted" />
        </button>
      )}

      {/* "Any of these groups": its conditions are edited in the dialog. */}
      {toList(f.any_of).length > 0 && !embedded && (
        <button
          type="button"
          data-filter-groups="true"
          data-filter-active="true"
          onClick={() => onEditGroups?.()}
          className="flex h-6 items-center gap-1 rounded-md border border-accent/50 bg-accent/10 px-2 text-[11px] text-text transition-colors hover:border-accent"
        >
          <Split className="h-3 w-3" />
          {t("filter.groups.chip", { count: toList(f.any_of).length })}
        </button>
      )}

      <FacetChooser
        shown={shown}
        unavailable={unavailable}
        onToggle={toggleFacet}
        slotLabel={slotLabel}
        label={embedded ? t("filter.groups.addCondition") : undefined}
        onAddGroups={embedded ? undefined : onEditGroups}
      />
      </div>

      {!embedded && (clearCount > 0 || smart?.canSave || smart?.editing) && (
        <div data-filter-actions="true" className="filter-bar-actions flex shrink-0 items-center gap-1.5">
          {clearCount > 0 && (
            <button
              type="button"
              onClick={() => (onClear ? onClear() : onChange({}))}
              className={ACTION_CHIP}
            >
              <X className="h-2.5 w-2.5" />
              <span>{t("filter.clear", { count: clearCount })}</span>
            </button>
          )}
          <SmartCollectionControls smart={smart} />
        </div>
      )}
    </div>
  );
}
