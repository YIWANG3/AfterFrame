// This photo's camera's logos in the frame's panel, each its own cell: its brand's (Sony's α and
// SONY, or the logo of mine the brand was given) and its model's own, if there is one. The one in
// the frame is marked; another pressed takes its place, or is put in. The last cell opens the
// chooser: which logo the brand, or only this model, has on every photo; the default, one of the
// camera logos of mine of this brand, or an upload that becomes one. Custom logos (a signature)
// are another row (MyLogosRow) and never mix in.

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus } from "lucide-react";
import api from "../../../api";
import { localFileUrl } from "../../../utils/format";
import { loadPersonalLogos, subscribePersonalLogos } from "../render/personalLogos";
import LogoPicker, { LOGO_TILE, LogoPreview } from "./LogoPicker";
import { insideRefs, useLayer } from "../../../ui/layers";

const markOf = (logo) => ({ mine: logo.id, src: localFileUrl(logo.path), tintable: logo.tintable });

/**
 * @param {object} props
 *   cameraLogo: useFrameTool.cameraLogo
 *   current: the mark the one in the frame is drawn as, { id, mine } (useFrameTool.cameraMarkOf),
 *     or null: there is none
 *   onPick({ level, variant }): a mark pressed
 *   onChoose(logo | null, scope): the logo the "brand" or the "model" is given, null its own
 */
export default function CameraLogosBlock({ cameraLogo, current = null, onPick, onChoose }) {
  const { t } = useTranslation("editor");
  const [logos, setLogos] = useState([]);
  const [choosing, setChoosing] = useState(null); // "brand" | "model" | null
  const rootRef = useRef(null);

  // Again with a choice: the chooser asks for the list anew, and one of it may not be in this.
  useEffect(() => {
    let alive = true;
    const load = () => loadPersonalLogos().then((list) => { if (alive) setLogos(list); });
    load();
    const unsubscribe = subscribePersonalLogos(load);
    return () => { alive = false; unsubscribe(); };
  }, [cameraLogo.brandChoice, cameraLogo.modelChoice]);

  // The chooser closes on a click elsewhere or Esc. It is a layer over the
  // editor (ui/layers.js): Esc closes it and not the editor.
  useLayer(!!choosing, { kind: "popover", onEscape: () => setChoosing(null), contains: insideRefs(rootRef) });
  useEffect(() => {
    if (!choosing) return undefined;
    const onPointer = (event) => { if (!rootRef.current?.contains(event.target)) setChoosing(null); };
    // Capture: a canvas layer's pointerdown stops propagation.
    document.addEventListener("pointerdown", onPointer, true);
    return () => document.removeEventListener("pointerdown", onPointer, true);
  }, [choosing]);

  const { brandName, modelName, modelKey, brandKey, brandChoice, modelChoice, brandMarks, modelMarks } = cameraLogo;
  const logoOf = (id) => logos.find((logo) => logo.id === id) || null;
  const mineOf = (id) => (id && logoOf(id) ? [markOf(logoOf(id))] : null);
  const brandCells = mineOf(brandChoice) ?? brandMarks;
  const modelCells = mineOf(modelChoice) ?? modelMarks;
  const nameOf = (mark) => (mark.id === "christmas" ? t("frame.christmasLogo", { brand: brandName }) : null);
  const isOn = (mark) => !!current && (mark.mine ? current.mine === mark.mine : !current.mine && current.id === mark.id);
  const cells = [...brandCells.map((mark) => ({ mark, level: "brand" })), ...modelCells.map((mark) => ({ mark, level: "model" }))];
  const canChoose = api.has("importPersonalLogo");
  const titleFor = (scope) => t(scope === "brand" ? "frame.brandLogoFor" : "frame.modelLogoFor", { name: scope === "brand" ? brandName : modelName });

  return (
    <div ref={rootRef} className="relative min-w-0 flex-1" data-camera-logos="true" data-camera-logo={brandKey} data-brand-choice={brandChoice || ""} data-model-choice={modelChoice || ""}>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(48px,1fr))] gap-1.5">
        {cells.map(({ mark, level }) => (
          <button
            key={`${level}|${mark.src}`}
            type="button"
            data-place-camera-logo={level}
            data-mark={mark.id || "mine"}
            aria-pressed={isOn(mark)}
            title={nameOf(mark) ?? t("frame.placeCameraLogo")}
            onClick={() => { if (!isOn(mark)) onPick({ level, variant: mark.id }); }}
            className={`${LOGO_TILE} !h-8 ${isOn(mark) ? "!border-[rgb(var(--accent-color))]" : ""}`}
          >
            <LogoPreview src={mark.src} tintable={mark.tintable} alt={nameOf(mark) ?? brandName} />
          </button>
        ))}
        {canChoose && (
          <button
            type="button"
            data-change-camera-logo="brand"
            aria-expanded={!!choosing}
            title={titleFor("brand")}
            aria-label={titleFor("brand")}
            onClick={() => setChoosing((open) => (open ? null : "brand"))}
            className="flex h-8 w-full items-center justify-center rounded-md border border-dashed border-border/70 text-muted2 transition-colors hover:border-border hover:text-text"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {choosing && (
        // As wide as the panel's rows: past the name on one side and the cross on the other.
        <div className="absolute -left-[54px] -right-[22px] z-20 mt-1 rounded-lg border border-border/70 bg-chrome p-2 shadow-overlay">
          {modelKey && (
            <div className="mb-2 flex gap-1">
              {["brand", "model"].map((scope) => (
                <button
                  key={scope}
                  type="button"
                  data-camera-logo-scope={scope}
                  aria-pressed={choosing === scope}
                  onClick={() => setChoosing(scope)}
                  className={`min-w-0 flex-1 truncate rounded px-1.5 py-1 text-[10.5px] transition-colors ${choosing === scope ? "bg-[var(--fill-2)] text-text" : "text-muted hover:text-text"}`}
                >
                  {scope === "brand" ? brandName : modelName}
                </button>
              ))}
            </div>
          )}
          <LogoPicker
            title={titleFor(choosing)}
            selectedId={choosing === "brand" ? brandChoice : modelChoice}
            // A model's Default: its built-in logo, else whatever the brand shows.
            defaultMarks={choosing === "brand" ? brandMarks : (modelMarks.length ? modelMarks : brandCells)}
            defaultLabel={choosing === "model" && !modelMarks.length ? t("frame.followBrand") : undefined}
            // This brand's camera logos only.
            rankOf={(logo) => (logo.kind === "camera" && logo.brand === brandKey ? 0 : Infinity)}
            importOptions={{ kind: "camera", brand: brandKey }}
            onPick={(logo) => { setChoosing(null); onChoose?.(logo, choosing); }}
          />
        </div>
      )}
    </div>
  );
}
