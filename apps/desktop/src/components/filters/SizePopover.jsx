import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Select, TextInput } from "../../ui";
import Popover, { MatchModes } from "./Popover";
import { fromList, setOrDelete, toList } from "./filterValues";
import { parseBounds, parseRatio, SIZE_KEYS, sizeUnit, UNITS } from "../../utils/sizeFilters";

const RATIOS = ["1:1", "3:2", "2:3", "4:3", "3:4", "5:4", "4:5", "16:9", "9:16"];

function summary(id, filters, t) {
  if (id === "aspect_ratio") return toList(filters.aspect_ratio).join(", ");
  const unit = id === "file_size" ? sizeUnit(filters) : "px";
  const range = (name) => {
    const multiplier = UNITS[unit] || 1;
    const lo = filters[`${name}_min`];
    const hi = filters[`${name}_max`];
    if (lo == null && hi == null) return "";
    if (lo == null) return `≤ ${hi / multiplier}`;
    if (hi == null) return `≥ ${lo / multiplier}`;
    return lo === hi ? String(lo / multiplier) : `${lo / multiplier}–${hi / multiplier}`;
  };
  if (id === "file_size") return `${range(id)} ${unit}`;
  const width = range("width");
  const height = range("height");
  if (width && height) return `${width} × ${height} px`;
  return `${t(width ? "filter.size.width" : "filter.size.height")} ${width || height} px`;
}

// Mount on open. Only Apply commits the draft, so typing a second bound
// never flashes an empty gallery or stores a half-entered value.
function SizeEditor({ id, filters, onChange, excluded, close }) {
  const { t } = useTranslation("nav");
  const [mode, setMode] = useState(excluded ? "exclude" : "include");
  const [unit, setUnit] = useState(() => id === "file_size" ? sizeUnit(filters) : null);
  const ratio = id === "aspect_ratio";
  const [fields, setFields] = useState(() => ratio ? {} : Object.fromEntries(SIZE_KEYS[id].map((key) =>
    [key, filters[key] == null ? "" : String(filters[key] / (UNITS[unit] || 1))]
  )));
  const [ratios, setRatios] = useState(() => toList(filters.aspect_ratio));
  const [custom, setCustom] = useState("");
  const extra = parseRatio(custom);
  const selected = extra && !ratios.includes(extra) ? [...ratios, extra] : ratios;
  const bounds = ratio ? { aspect_ratio: fromList(selected) } : parseBounds(fields, unit);
  const invalid = !bounds || (ratio && !!custom.trim() && !extra);
  function commit(values) {
    let next = filters;
    for (const key of SIZE_KEYS[id]) next = setOrDelete(next, key, values[key]);
    const excludedIds = toList(filters.exclude).filter((name) => name !== id);
    if (mode === "exclude" && SIZE_KEYS[id].some((key) => next[key] != null)) excludedIds.push(id);
    onChange(setOrDelete(next, "exclude", fromList(excludedIds)));
    close();
  }
  const apply = () => { if (!invalid) commit(bounds); };
  function onKeyDown(event) {
    if (event.key === "Enter" && !event.nativeEvent.isComposing && event.target.tagName === "INPUT") {
      event.preventDefault();
      event.stopPropagation();
      apply();
    }
  }
  return (
    <div className="flex flex-col gap-2 p-1 text-[11px] text-text" onKeyDown={onKeyDown}>
      <MatchModes modes={["include", "exclude"]} mode={mode} onMode={setMode} />
      {ratio ? (
        <>
          <div className="grid max-h-36 grid-cols-3 gap-1 overflow-y-auto">
            {[...new Set([...RATIOS, ...toList(filters.aspect_ratio)])].map((value) => {
              const on = ratios.includes(value);
              return (
                <button key={value} type="button" aria-pressed={on}
                  className={`rounded-md border py-1 tabular-nums ${on ? "border-accent/60 bg-accent/10" : "border-border/70 hover:bg-hover"}`}
                  onClick={() => setRatios(on ? ratios.filter((r) => r !== value) : [...ratios, value])}>
                  {value}
                </button>
              );
            })}
          </div>
          <label className="flex items-center justify-between gap-2">
            {t("filter.size.custom")}
            <TextInput className="w-28" value={custom} onChange={setCustom} placeholder="21:9" aria-invalid={invalid} />
          </label>
        </>
      ) : (
        <div className="grid grid-cols-[auto_1fr_1fr] items-center gap-2">
          <span className="text-muted">{unit ? t("filter.size.unit") : t("filter.size.pixels")}</span>
          <span className="text-muted">{t("filter.min")}</span>
          <span className="text-muted">{t("filter.max")}</span>
          {(unit ? ["file_size"] : ["width", "height"]).map((name) => (
            <div key={name} className="contents">
              {unit ? (
                <Select value={unit} onChange={setUnit} aria-label={t("filter.size.unit")}>
                  {Object.keys(UNITS).map((u) => <option key={u} value={u}>{u}</option>)}
                </Select>
              ) : <span>{t(`filter.size.${name}`)}</span>}
              {["min", "max"].map((side) => {
                const key = `${name}_${side}`;
                return (
                  <TextInput key={key} className="min-w-0 tabular-nums" inputMode={unit && unit !== "B" ? "decimal" : "numeric"}
                    aria-label={t(`filter.size.${name}`) + " " + t(`filter.${side}`)}
                    placeholder={t("filter.size.any")} value={fields[key]} aria-invalid={invalid}
                    onChange={(value) => setFields({ ...fields, [key]: value })} />
                );
              })}
            </div>
          ))}
        </div>
      )}
      <p role={invalid ? "alert" : undefined} className={invalid ? "text-error" : "text-muted"}>
        {invalid ? t(ratio ? "filter.size.invalidRatio" : "filter.size.invalidRange") : t(`filter.size.hint.${id}`)}
      </p>
      <div className="flex items-center justify-between border-t border-border/60 pt-2">
        <Button size="sm" variant="ghost" onClick={() => commit({})}>{t("filter.reset")}</Button>
        <Button size="sm" variant="primary" disabled={invalid} onClick={apply}>{t("filter.size.apply")}</Button>
      </div>
    </div>
  );
}

export default function SizePopover({ id, label, filters, onChange }) {
  const { t } = useTranslation("nav");
  const active = SIZE_KEYS[id].some((key) => toList(filters[key]).length > 0);
  const excluded = toList(filters.exclude).includes(id);
  const text = active ? summary(id, filters, t) : label;
  return (
    <Popover label={label} active={active} width={282} excluded={excluded}
      summary={excluded ? t("filter.matchExclude") + " " + text : text}>
      {(close) => <SizeEditor id={id} filters={filters} onChange={onChange} excluded={excluded} close={close} />}
    </Popover>
  );
}
