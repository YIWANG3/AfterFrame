import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";
import { offeredAnalyses } from "../hooks/useAnalysisOffer";
import { Button, Toggle, Z } from "../ui";
import { formatDownload } from "../utils/format";
import ChalkArt from "./ChalkArt";
import { useCornerAbove } from "./CornerCards";

// `children`: its control, given the id of the hint that goes with it.
function Row({ name, hint, children }) {
  const id = useId();
  return (
    <div className="flex min-h-[46px] items-center justify-between gap-5 py-1">
      <div className="min-w-0">
        <div className="text-[13px] font-medium leading-[18px] text-text">{name}</div>
        <div id={id} className="text-[12px] leading-[17px] text-muted">{hint}</div>
      </div>
      <div className="shrink-0">{children(id)}</div>
    </div>
  );
}

// Over the foot of the gallery after the first import (useAnalysisOffer).
// `revision`: changes with the library's photos. `offer`: what that hook gives.
export default function AnalysisOffer({ catalogPath, revision, offer: { started, chosen, choose, start: onStart, later }, onAccount }) {
  const { t } = useTranslation("app", { keyPrefix: "analysisOffer" });
  const card = useRef(null);
  const [can, setCan] = useState(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(null);
  // The model can also come from Settings while the card is here, and photos
  // can be removed.
  useEffect(() => {
    let latest = 0;
    async function read() {
      const turn = ++latest;
      const next = await offeredAnalyses(catalogPath);
      if (turn === latest && next) setCan(next);
    }
    void read();
    window.addEventListener("semantic:changed", read);
    return () => { latest = -1; window.removeEventListener("semantic:changed", read); };
  }, [catalogPath, revision]);
  const rows = ["people", "text", "scene"].filter((id) => can?.[id] && !started?.includes(id));
  useCornerAbove(card, rows.length > 0);
  if (!rows.length) return null;

  const on = Object.fromEntries(rows.map((id) => [id, chosen[id]]));
  const downloads = on.scene && !can.installed;

  async function start() {
    setBusy(true);
    setFailed(null);
    try {
      await onStart(on);
    } catch (error) {
      setFailed(error?.busy ? "busy" : "failed");
      setBusy(false);
    }
  }

  return (
    <div style={{ zIndex: Z.tour }} className="analysis-offer-dock pointer-events-none absolute inset-x-0 bottom-4 flex justify-center px-4">
      <section ref={card} aria-labelledby="analysis-offer-title" data-testid="analysis-offer"
        className="floating-status-card analysis-offer chalk pointer-events-auto w-[684px] max-w-full">
        <div className="analysis-offer-art"><ChalkArt name="flashlight" /></div>
        <div className="min-w-0 flex-1">
          <h2 id="analysis-offer-title" className="chalk-title text-[22px] leading-[29px] text-text">{t("title")}</h2>
          <p id="analysis-offer-hint" className="mb-2 mt-1 text-[12px] leading-[18px] text-muted">{t("hint")}</p>
          {rows.map((id) => (
            <Row key={id} name={t(id)} hint={t(id === "scene" && !can.installed ? "sceneDownload" : id + "Hint", { size: formatDownload(can.size).replace(" ", "\u00a0") })}>
              {(hint) => <Toggle label={t(id)} describedBy={hint} on={on[id]} disabled={busy} onChange={(value) => choose(id, value)} />}
            </Row>
          ))}
          <div className="mt-1.5 border-t border-border/50 pt-1.5">
            <Row name={t("ai")} hint={t("aiHint")}>
              {(hint) => <Button size="sm" aria-describedby={hint} disabled={busy} onClick={onAccount}>{t("account")}</Button>}
            </Row>
          </div>
          {failed && <p role="alert" className="mt-2 text-xs text-error">{t(failed)}</p>}
          <div className="mt-3 flex items-center justify-end gap-1.5">
            <Button variant="ghost" disabled={busy} onClick={later}>{t("later")}</Button>
            <Button variant="primary" aria-describedby="analysis-offer-hint" disabled={busy || !rows.some((id) => on[id])} onClick={start}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {t(downloads ? "startDownload" : "start")}
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}
