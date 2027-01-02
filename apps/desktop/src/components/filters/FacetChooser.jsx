import { useTranslation } from "react-i18next";
import { Check, Split } from "lucide-react";
import api from "../../api";
import { COLOR_KEYS } from "./ColorPopover";
import Popover from "./Popover";
import { TEXT_FACETS } from "./TextContainsPopover";
import { SIZE_KEYS } from "../../utils/sizeFilters";
import { FACET_GROUPS } from "./barLayout";

// Every facet the bar can show: the filter keys it owns and the capability
// it needs. What sits on the bar is the user's list (barLayout.js), picked
// here under "Add filter" in the groups' order; a facet that is filtering
// (a smart collection's rule, a person picked from the wall) shows whether
// ticked or not: what narrows the grid must always be on the bar. A row
// marked None here has nothing to offer in this view; ticked, its chip is
// still on the bar and says the same when opened.
export const FACET_SLOTS = [
  { id: "missing", keys: ["missing"], capability: "fileSystem" },
  { id: "camera", keys: ["camera"] },
  { id: "lens", keys: ["lens"] },
  { id: "tag", keys: ["tag", "tag_match", "tag_group"] },
  { id: "asset_type", keys: ["asset_type"], capability: "video" },
  { id: "extension", keys: ["extension"] },
  { id: "orientation", keys: ["orientation"] },
  ...Object.entries(SIZE_KEYS).map(([id, keys]) => ({ id, keys })),
  { id: "location_source", keys: ["location_source"] },
  { id: "country", keys: ["country"] },
  { id: "city", keys: ["city"] },
  { id: "text", keys: TEXT_FACETS },
  { id: "color", keys: COLOR_KEYS, capability: "colors" },
  { id: "annotated", keys: ["annotated"], capability: "annotation" },
  { id: "has_raw", keys: ["has_raw"] },
  // Faces, cats and dogs, and a named person or pet: one chip.
  { id: "person_group", keys: ["person_group", "people", "pets"], capability: "people" },
  { id: "in_collection", keys: ["in_collection"] },
  { id: "iso", keys: ["iso_min", "iso_max"] },
  { id: "aperture", keys: ["aperture_min", "aperture_max"] },
  { id: "focal", keys: ["focal_min", "focal_max"] },
  { id: "date", keys: ["date_from", "date_to", "date_within_days"] },
  { id: "rating", keys: ["rating_min", "rating_max"] },
  { id: "flag", keys: ["flag"] },
];

export default function FacetChooser({ shown, unavailable = [], onToggle, slotLabel, label, onAddGroups }) {
  const { t } = useTranslation("nav");
  const available = (id) => {
    const slot = FACET_SLOTS.find((entry) => entry.id === id);
    return !!slot && (!slot.capability || api.can(slot.capability));
  };
  const row = (id) => {
    const on = shown.includes(id);
    const none = unavailable.includes(id);
    return (
      <button
        key={id}
        type="button"
        role="checkbox"
        aria-checked={on}
        data-facet-slot={id}
        data-unavailable={none ? "true" : undefined}
        title={none ? t(`filter.unavailable.${id}`, { defaultValue: t("filter.unavailable.default", { label: slotLabel(id) }) }) : undefined}
        onClick={() => onToggle(id)}
        className={[
          "flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-[11px] hover:bg-hover",
          on && !none ? "text-text" : "text-muted",
        ].join(" ")}
      >
        <span className={[
          "flex h-3 w-3 shrink-0 items-center justify-center rounded-[3px] border",
          on ? "border-accent/70 bg-accent/15" : "border-border",
        ].join(" ")}
        >
          {on && <Check className="h-2.5 w-2.5 text-accent stroke-[1.5]" />}
        </span>
        <span className="truncate">{slotLabel(id)}</span>
        {none && <span className="ml-auto shrink-0 pl-2 text-[10px] text-muted2">{t("filter.noneHere")}</span>}
      </button>
    );
  };
  const groups = FACET_GROUPS.map((group) => ({ ...group, slots: group.slots.filter(available) })).filter((group) => group.slots.length > 0);
  // Two columns, so the whole list fits without scrolling: Organize and
  // Capture on the left, the rest on the right.
  const columns = [groups.filter((group) => group.id === "organize" || group.id === "capture"), groups.filter((group) => group.id !== "organize" && group.id !== "capture")];
  return (
    <Popover label={label || t("filter.addFacet")} width={340}>
      <div className="popover-scroll -mr-2 grid max-h-[420px] grid-cols-2 gap-x-2 overflow-y-auto pr-1" data-facet-chooser="true">
        {columns.map((column, index) => (
          <div key={index} className="min-w-0">
            {column.map((group) => (
              <div key={group.id} data-facet-group={group.id} className="mb-1">
                <div className="px-2 pb-0.5 pt-1 text-[10px] text-muted2">{t(`filter.section.${group.id}`)}</div>
                {group.slots.map(row)}
              </div>
            ))}
          </div>
        ))}
      </div>
      {onAddGroups && (
        <button
          type="button"
          data-filter-groups-entry="true"
          onClick={onAddGroups}
          className="mt-1 flex w-full items-center gap-2 rounded-md border-t border-border/60 px-2 pb-1 pt-1.5 text-left text-[11px] text-muted hover:bg-hover hover:text-text"
        >
          <Split className="h-3 w-3" />
          {t("filter.groups.entry")}
        </button>
      )}
    </Popover>
  );
}
