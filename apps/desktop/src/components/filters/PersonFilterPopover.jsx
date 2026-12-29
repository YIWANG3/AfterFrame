import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check } from "lucide-react";
import api from "../../api";
import { localFileUrl } from "../../utils/format";
import FaceCrop from "../FaceCrop";
import Popover, { MatchModes } from "./Popover";
import { toList, fromList } from "./filterValues";

// Who and what is in the photo, one chip: faces (has / has none), cats and
// dogs, and a named person or pet. Within a section several picks are any of
// them; the sections are all of them. Named people load when the panel opens,
// so someone just named on the people wall is there.
const FACE_VALUES = ["with_faces", "without_faces"];
const PET_VALUES = ["cat", "dog"];

// The stored pets value as rows: "any" (from an older rule or an agent) is
// both cats and dogs; "none" stays a row of its own while it is set.
const petPicks = (pets) => toList(pets).flatMap((value) => (value === "any" ? PET_VALUES : [String(value)]));

function CheckRow({ on, label, count, onClick, testValue }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      data-facet-option={testValue}
      onClick={onClick}
      className={[
        "flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-[11px] hover:bg-hover",
        on ? "text-text" : "text-muted",
      ].join(" ")}
    >
      <span className="flex min-w-0 items-center gap-2">
        <span className={["flex h-3 w-3 shrink-0 items-center justify-center rounded-[3px] border", on ? "border-accent/70 bg-accent/15" : "border-border"].join(" ")}>
          {on && <Check className="h-2.5 w-2.5 text-accent stroke-[1.5]" />}
        </span>
        <span className="truncate">{label}</span>
      </span>
      {count != null && <span className="shrink-0 text-[10px] tabular-nums text-muted2">{count}</span>}
    </button>
  );
}

const SectionLabel = ({ children }) => <div className="px-2 pb-0.5 pt-1.5 text-[10px] text-muted2">{children}</div>;

export default function PersonFilterPopover({
  value, personGroup, onSelect, mode, onMode,
  people, pets, faceOptions = [], petOptions = [], onPeople, onPets, onClear,
}) {
  const { t } = useTranslation("nav");
  const [known, setKnown] = useState([]);
  const match = (personGroup?.group_id === value ? personGroup : null)
    || known.find((group) => group.group_id === value);
  const name = match?.name?.trim() || t("filter.person");
  const excluded = !!value && mode === "exclude";
  const faces = toList(people).map(String).filter((v) => FACE_VALUES.includes(v));
  const petList = petPicks(pets);
  const countOf = (options, v) => options.find((option) => option.value === v)?.count ?? 0;
  const toggle = (list, v) => (list.includes(v) ? list.filter((other) => other !== v) : [...list, v]);
  const setPets = (next) => onPets?.(next.length === 2 && PET_VALUES.every((v) => next.includes(v)) ? "any" : fromList(next));
  const picks = [
    ...faces.map((v) => t(`filter.peopleValue.${v}`)),
    ...petList.map((v) => t(`filter.petsValue.${v}`, { defaultValue: v })),
    ...(value ? [excluded ? t("filter.excludedPerson", { value: name }) : name] : []),
  ];
  const summary = picks.length > 1 ? t("filter.pickedMore", { first: picks[0], count: picks.length - 1 }) : picks[0];
  const showFaces = faceOptions.length > 0 || faces.length > 0;
  const showPets = petOptions.length > 0 || petList.length > 0;
  return (
    <Popover
      label={t("filter.person")}
      active={picks.length > 0}
      summary={summary}
      width={240}
      excluded={excluded && picks.length === 1}
    >
      <button
        type="button"
        className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-[11px] text-muted hover:bg-hover hover:text-text"
        onClick={() => onClear?.()}
      >
        <span className="flex h-3 w-3 items-center justify-center">{picks.length === 0 && <Check className="h-3 w-3 text-accent" />}</span>
        {t("filter.anyValue")}
      </button>
      {showFaces && (
        <div data-person-section="faces">
          <SectionLabel>{t("filter.personSection.faces")}</SectionLabel>
          {FACE_VALUES.filter((v) => countOf(faceOptions, v) > 0 || faces.includes(v)).map((v) => (
            <CheckRow key={v} on={faces.includes(v)} label={t(`filter.peopleValue.${v}`)} count={countOf(faceOptions, v)} testValue={v}
              onClick={() => onPeople?.(fromList(toggle(faces, v)))} />
          ))}
        </div>
      )}
      {showPets && (
        <div data-person-section="pets">
          <SectionLabel>{t("filter.personSection.pets")}</SectionLabel>
          {[...PET_VALUES, ...petList.filter((v) => !PET_VALUES.includes(v))].filter((v) => countOf(petOptions, v) > 0 || petList.includes(v)).map((v) => (
            <CheckRow key={v} on={petList.includes(v)} label={t(`filter.petsValue.${v}`, { defaultValue: v })} count={PET_VALUES.includes(v) ? countOf(petOptions, v) : null} testValue={v}
              onClick={() => setPets(toggle(petList, v))} />
          ))}
        </div>
      )}
      <div data-person-section="who">
        {(showFaces || showPets) && <SectionLabel>{t("filter.personSection.who")}</SectionLabel>}
        {value && onMode && <MatchModes modes={["include", "exclude"]} mode={mode} onMode={onMode} />}
        <PersonFilterOptions value={value} onSelect={onSelect} onLoaded={setKnown} hideAny />
      </div>
    </Popover>
  );
}

export function PersonFilterOptions({ value, onSelect, onLoaded, hideAny = false }) {
  const { t } = useTranslation("nav");
  const [groups, setGroups] = useState(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const rows = await api.listPeopleGroups() || [];
        const named = rows.filter((group) => group.name?.trim());
        if (!cancelled) { setGroups(named); onLoaded?.(named); }
      } catch {
        if (!cancelled) setGroups([]);
      }
    })();
    return () => { cancelled = true; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const label = t("filter.person");
  return (
    <div className="popover-scroll -mr-2 max-h-[280px] overflow-y-auto pr-1">
      {!hideAny && (
        <button
          type="button"
          className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-[11px] text-muted hover:bg-hover hover:text-text"
          onClick={() => onSelect(undefined)}
        >
          <span className="flex h-3 w-3 items-center justify-center">{!value && <Check className="h-3 w-3 text-accent" />}</span>
          {t("filter.any", { label })}
        </button>
      )}
      {groups === null ? (
        <div className="px-2 py-2 text-[11px] text-muted2">{t("people.loading")}</div>
      ) : groups.length === 0 ? (
        <div className="px-2 py-2 text-[11px] text-muted2">{t("filter.noNamedPeople")}</div>
      ) : groups.map((group) => (
        <button
          key={group.group_id}
          type="button"
          className={[
            "flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-[11px] hover:bg-hover",
            value === group.group_id ? "text-text" : "text-muted",
          ].join(" ")}
          onClick={() => onSelect(value === group.group_id ? undefined : group)}
        >
          <span className="flex min-w-0 items-center gap-2">
            <span className="flex h-3 w-3 shrink-0 items-center justify-center">{value === group.group_id && <Check className="h-3 w-3 text-accent" />}</span>
            <FaceCrop
              src={localFileUrl(group.cover_preview_path || group.cover_image_path)}
              bbox={group.cover_bbox}
              size={20}
              className="shrink-0 rounded-full"
            />
            <span className="truncate">{group.name}</span>
          </span>
          <span className="shrink-0 text-[10px] tabular-nums text-muted2">{group.face_count}</span>
        </button>
      ))}
    </div>
  );
}
