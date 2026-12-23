import { useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "../ui";
import { fileName } from "../utils/format";

function bytes(n) {
  return n.toLocaleString() + " B";
}

function Compare({ before, after, limited }) {
  const { t } = useTranslation("app", { keyPrefix: "exportPhotos.preview" });
  const [actual, setActual] = useState(false);
  const [original, setOriginal] = useState(false);
  const [holding, setHolding] = useState(false);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const drag = useRef(null);
  const showSource = original || holding;
  const change = before.bytes && (after.bytes - before.bytes) / before.bytes;
  const percent = new Intl.NumberFormat(undefined, {
    style: "percent", signDisplay: "exceptZero", maximumFractionDigits: 1,
  });
  function move(view, x, y) {
    const bound = (delta, image, frame) => {
      const space = Math.max(0, (image - frame) / 2);
      return Math.min(space, Math.max(-space, delta));
    };
    setOffset({ x: bound(x, after.width, view.clientWidth), y: bound(y, after.height, view.clientHeight) });
  }

  function pane(photo, label, side) {
    return (
      <div key={side} role="group" aria-label={label} tabIndex={0}
        className={(side === "source" ? showSource ? "flex" : "hidden" : showSource ? "hidden" : "flex") +
          " min-[960px]:flex relative [container-type:size] h-[clamp(180px,33vh,410px)] min-w-0 touch-none select-none items-center justify-center overflow-hidden rounded-lg bg-neutral-900 outline-none focus-visible:ring-2 focus-visible:ring-accent " +
          (actual ? "cursor-grab active:cursor-grabbing" : "cursor-pointer")}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          if (!actual && side === "output" && window.innerWidth < 960) setHolding(true);
          drag.current = { x: event.clientX - offset.x, y: event.clientY - offset.y };
        }}
        onPointerMove={(event) => {
          if (actual && drag.current) move(event.currentTarget, event.clientX - drag.current.x, event.clientY - drag.current.y);
        }}
        onLostPointerCapture={() => { drag.current = null; setHolding(false); }}
        onKeyDown={(event) => {
          const step = event.shiftKey ? 120 : 32;
          const delta = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[event.key];
          if (!actual || !delta) return;
          event.preventDefault();
          move(event.currentTarget, offset.x + delta[0], offset.y + delta[1]);
        }}>
        <img src={photo.url} alt={label} draggable={false}
          className="pointer-events-none shrink-0 bg-[repeating-conic-gradient(#aaa_0_25%,#eee_0_50%)] [background-size:16px_16px]"
          style={actual ? {
            maxWidth: "none", width: after.width, height: after.height, transform: `translate(${offset.x}px, ${offset.y}px)`,
          } : { width: `min(100cqw, ${100 * after.width / after.height}cqh)`, aspectRatio: `${after.width}/${after.height}` }} />
        <span className="pointer-events-none absolute top-2 left-2 rounded bg-black/70 px-2 py-1 text-[11px] text-white">{label}</span>
      </div>
    );
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Button aria-pressed={!actual} variant={actual ? "secondary" : "primary"} onClick={() => setActual(false)}>{t("fit")}</Button>
        <Button aria-pressed={actual} variant={actual ? "primary" : "secondary"} onClick={() => setActual(true)}>100%</Button>
        <Button className="min-[960px]:hidden" aria-pressed={original} onClick={() => setOriginal(!original)}>
          {original ? t("showOutput") : t("showOriginal")}
        </Button>
      </div>
      <div className="grid grid-cols-1 gap-2 min-[960px]:grid-cols-2">
        {pane(before, t("original"), "source")}
        {pane(after, t("output"), "output")}
      </div>
      <div aria-live="polite" className="space-y-1 tabular-nums">
        <p className="text-muted">{t("original")} · {before.width} × {before.height} px · {bytes(before.bytes)}</p>
        <p>{t("output")} · {after.width} × {after.height} px · {bytes(after.bytes)}
          {!!before.bytes && " (" + percent.format(change) + ")"}</p>
        {limited && <p className={after.problem ? "text-error" : "text-accent"}>{t(after.problem ? "over" : "fits")}</p>}
      </div>
      <p className="text-[11px] text-muted">{actual ? t("pan") : t("single")}</p>
    </>
  );
}

export default function PhotoExportPreview({ rows, example, sample, onChange, disabled, valid, limited }) {
  const { t } = useTranslation("app", { keyPrefix: "exportPhotos.preview" });
  const index = rows.indexOf(example);
  return (
    <section aria-label={t("title")} className="min-w-0 space-y-3">
      <div className="flex items-center gap-2">
        <Button variant="icon" disabled={disabled || !index} aria-label={t("previous")} onClick={() => onChange(rows[index - 1].version)}>
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <span className="min-w-0 flex-1 truncate text-center" title={example.item.image_path}>
          {index + 1} / {rows.length} · {fileName(example.item.image_path)}
        </span>
        <Button variant="icon" disabled={disabled || index === rows.length - 1} aria-label={t("next")} onClick={() => onChange(rows[index + 1].version)}>
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
      {!valid ? <p>{t("invalid")}</p>
        : !sample ? <p role="status">{t("loading")}</p>
          : sample.problem ? <p role="alert">{t("error." + sample.problem, { defaultValue: t("failed") })}</p>
            : <Compare key={sample.id} before={sample.before} after={sample.after} limited={limited} />}
    </section>
  );
}
