import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { photoSize, validSize } from "../../shared/photoSize.mjs";
import api from "../api";
import { Select, TextInput } from "../ui";
import { fileName } from "../utils/format";

function Dimensions({ row, rule }) {
  const { t } = useTranslation("app", { keyPrefix: "exportPhotos" });
  const [measured, setMeasured] = useState(null);
  const needsPixels = !row.width;
  useEffect(() => {
    if (!needsPixels) return;
    let stale = false;
    api.measurePhotoExport({ source: row.item.image_path, version: row.version })
      .then((result) => { if (!stale) setMeasured(result); })
      .catch(() => { if (!stale) setMeasured({ problem: "decode" }); });
    return () => { stale = true; };
  }, [row, needsPixels]);
  const source = needsPixels ? measured : row;
  if (!source) return t("checking");
  if (source.problem) return t(source.problem);
  const target = photoSize(source, rule);
  return <span className="tabular-nums">{source.width} × {source.height} → {target.width} × {target.height} px</span>;
}

export default function PhotoSizeFields({ value, rule, onChange, rows, example, onExample, disabled }) {
  const { t } = useTranslation("app", { keyPrefix: "exportPhotos.size" });
  const valid = validSize(rule);
  const { choice } = value;
  const field = (key) => (
    <TextInput aria-label={t(key)} inputMode="numeric" size="md" className="w-[76px] tabular-nums"
      value={value[key]} disabled={disabled} aria-invalid={!valid}
      onChange={(text) => onChange({ ...value, [key]: text })} />
  );
  return (
    <>
      <span className="self-start pt-1.5 text-muted">{t("label")}</span>
      <div className="min-w-0 space-y-2">
        <Select size="md" aria-label={t("label")} value={choice} disabled={disabled}
          onChange={(next) => onChange({ ...value, choice: next })}>
          <option value="original">{t("original")}</option>
          {[1280, 1600, 2048].map((px) => <option key={px} value={px}>{t("preset", { px })}</option>)}
          <option value="edge">{t("custom")}</option>
          <option value="box">{t("box")}</option>
          <option value="percent">{t("percent")}</option>
        </Select>
        {choice === "edge" && <div className="flex items-center gap-2">{field("edge")} px</div>}
        {choice === "box" && (
          <div className="flex items-center gap-2">{field("width")} × {field("height")} px</div>
        )}
        {choice === "percent" && <div className="flex items-center gap-2">{field("percent")} %</div>}
        {!valid && <p role="alert" className="text-error">{t(choice === "percent" ? "badPercent" : "badPixels")}</p>}
        {choice !== "original" && <p className="text-[11px] text-muted">{t("fit")}</p>}
        {choice !== "original" && valid && example && (
          <div className="space-y-1">
            {rows.length > 1 && (
              <Select aria-label={t("example")} value={example.version} disabled={disabled} className="max-w-full truncate"
                onChange={onExample}>
                {rows.map((row) => <option key={row.version} value={row.version}>{fileName(row.item.image_path)}</option>)}
              </Select>
            )}
            <p aria-live="polite"><Dimensions key={example.version} row={example} rule={rule} /></p>
          </div>
        )}
      </div>
    </>
  );
}
