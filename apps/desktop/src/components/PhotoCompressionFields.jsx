import { useTranslation } from "react-i18next";
import { MIN_EXPORT_EDGE, validCompression } from "../../shared/photoCompression.mjs";
import { Select, TextInput } from "../ui";

export default function PhotoCompressionFields({ format, value, rule, onChange, disabled }) {
  const { t } = useTranslation("app", { keyPrefix: "exportPhotos.compress" });
  const valid = validCompression(format, rule);
  const set = (key) => (next) => onChange({ ...value, [key]: next });
  const field = (key, text, invalid) => (
    <TextInput size="md" aria-label={t(key)} value={text} onChange={set(key)} disabled={disabled}
      aria-invalid={invalid} inputMode={key === "limit" ? "decimal" : "numeric"} className="w-[72px] tabular-nums" />
  );
  const toggle = (key) => (
    <label className="flex cursor-pointer items-center gap-2">
      <input type="checkbox" checked={value[key]} disabled={disabled} className="accent-[rgb(var(--accent-color))]"
        onChange={(event) => set(key)(event.target.checked)} />
      {t(key)}
    </label>
  );
  return (
    <>
      <span className={format === "png" ? "text-muted" : "self-start pt-1.5 text-muted"}>{t("label")}</span>
      {format === "png" ? toggle("optimize") : (
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Select size="md" aria-label={t("label")} value={value.mode} onChange={set("mode")} disabled={disabled}>
              <option value="quality">{t("fixed")}</option>
              <option value="limit">{t("maximum")}</option>
            </Select>
            {rule.mode === "quality" && field("quality", value.quality ?? rule.quality, !valid)}
          </div>
          {rule.mode === "limit" && (
            <>
              <div className="flex items-center gap-2">
                {field("limit", value.limit, !rule.bytes)}
                <Select size="md" aria-label={t("unit")} value={value.unit} onChange={set("unit")} disabled={disabled}>
                  <option>KB</option><option>MB</option>
                </Select>
                {!!rule.bytes && <span className="break-all text-[11px] text-muted">{rule.bytes.toLocaleString()} B</span>}
              </div>
              <div className="flex items-center gap-2">
                {t("floor")}{field("floor", value.floor, !Number.isInteger(rule.floor) || rule.floor < 1 || rule.floor > 100)}
              </div>
              {toggle("shrink")}
              {value.shrink && <p className="text-[11px] text-muted">{t("minimum", { px: MIN_EXPORT_EDGE })}</p>}
            </>
          )}
          {!valid && <p role="alert" className="text-error">{t(rule.mode === "limit" && !rule.bytes ? "badLimit" : "badQuality")}</p>}
        </div>
      )}
    </>
  );
}
