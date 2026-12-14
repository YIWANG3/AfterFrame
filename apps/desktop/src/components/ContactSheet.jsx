import { memo, useLayoutEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import api from "../api";
import { LABEL_HEIGHT, LABEL_WIDTH } from "./contactLayout";

// Sticky labels share the grid's native scroll. The next section pushes
// the previous label away at the same boundary as its photos.
const GroupLabels = memo(function GroupLabels({ groups, kind }) {
  const { t, i18n } = useTranslation("nav");
  const names = useMemo(() => Array.from({ length: 12 }, (_, m) =>
    new Date(2000, m, 1).toLocaleDateString(i18n.language, { month: "short" })), [i18n.language]);
  function heading({ year, label }) {
    if (kind === "rating") return Number(label) ? t("zoom.stars", { count: Number(label) }) : t("filter.unrated");
    if (kind === "name") {
      if (label === "digits") return t("zoom.digits");
      if (label === "other") return t("zoom.symbols");
      return label;
    }
    return year || t("zoom.undated");
  }
  return (
    <div data-group-labels="" className="absolute inset-y-0 z-10 left-0 text-right text-[11px] leading-[16px] whitespace-nowrap text-muted tabular-nums"
      style={{ width: LABEL_WIDTH - 8 }}>
      {groups.map((group) => (
        <div key={group.start} className="absolute inset-x-0" style={{ top: group.top, height: group.height }}>
          <div data-testid={kind === "date" ? "year-label" : `${kind}-label`} className="sticky top-0 z-10 bg-app font-semibold text-text">
            {heading(group)}
          </div>
          {group.year && group.bands.map((band, i) => {
            const offset = i === 0 ? LABEL_HEIGHT : 0;
            return (
              <div key={band.start} className="absolute inset-x-0"
                style={{ top: band.top - group.top + offset, height: band.height - offset }}>
                <div data-testid="month-label" className="sticky" style={{ top: LABEL_HEIGHT }}>{names[band.month - 1]}</div>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
});

// A sheet decodes up to 128 previews at once. A sort moves the slots, but
// does not replace the pixels. Keep visible sheets even on a large display.
const BATCH = 128;
const BUDGET = 48 * 1024 * 1024;
function prune(cache, visible) {
  if (cache.bytes <= BUDGET) return;
  for (const sheet of cache.sheets) {
    if (sheet.ids.some((id) => visible.has(id) && cache.slots.get(id)?.sheet === sheet)) continue;
    cache.bytes -= sheet.bytes;
    cache.sheets.delete(sheet);
    for (const id of sheet.ids) {
      if (cache.slots.get(id)?.sheet === sheet) cache.slots.delete(id);
    }
    if (cache.bytes <= BUDGET) break;
  }
}

async function decode(result) {
  if (!result) return null;
  const image = new Image();
  image.src = "data:image/jpeg;base64," + result.jpeg;
  await image.decode();
  return { image, missing: new Set(result.missing), bytes: image.width * image.height * 4 };
}

export default function ContactSheet({ layout, entries, width, height, scroll, selected, primary,
  catalog, tiles, transition, hitBoxes, bust }) {
  const { t } = useTranslation("nav");
  const canvas = useRef(null);
  const overlay = useRef(null);
  const { pitch, groups, kind } = layout;
  useLayoutEffect(() => {
    if (width <= 0 || height <= 0) return;
    const node = canvas.current;
    const scale = devicePixelRatio || 1;
    const ctx = node.getContext("2d");
    if (node.width !== Math.round(width * scale)) node.width = Math.round(width * scale);
    if (node.height !== Math.round(height * scale)) node.height = Math.round(height * scale);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    const accent = getComputedStyle(node).color;
    const placeholder = getComputedStyle(node).backgroundColor;
    const size = pitch <= 6 ? 8 : pitch <= 12 ? 16 : pitch <= 24 ? 32 : pitch <= 64 ? 64 : 128;
    if (tiles.current?.catalog !== catalog) {
      tiles.current = { catalog, slots: new Map(), sheets: new Set(), bytes: 0 };
    }
    const cache = tiles.current;
    const slots = cache.slots;
    const visible = new Set(entries.map((e) => e.item.asset_id));
    const pending = [];
    const quick = [];
    for (const e of entries) {
      const { asset_id: id, asset_type, preview_path } = e.item;
      if (asset_type === "audio") continue;
      let slot = slots.get(id);
      if (slot && (slot.path !== preview_path || slot.stamp !== e.item.preview_updated_at || slot.bust !== bust[id])) {
        slots.delete(id);
        slot = null;
      }
      if (!slot) quick.push(e);
      if (!slot || (!slot.missing && slot.size < size)) pending.push(e);
    }
    prune(cache, visible);

    function draw(e, ctx) {
      const { item, left: x, width: edge } = e;
      const y = e.top - scroll;
      const id = item.asset_id;
      const h = e.imgHeight;
      const preview = transition?.boxes.get(id)?.image;
      const slot = slots.get(id);
      if (preview?.naturalWidth && (e.moving || !slot)) {
        const w = preview.naturalWidth;
        const height = preview.naturalHeight;
        const scale = Math.min(w / edge, height / h);
        const sw = edge * scale, sh = h * scale;
        ctx.drawImage(preview, (w - sw) / 2, (height - sh) / 2, sw, sh, x, y, edge, h);
      } else if (slot && !slot.missing) {
        const { sheet, index, size: s } = slot;
        ctx.drawImage(sheet.image, (index % 16) * s, Math.floor(index / 16) * s, s, s, x, y, edge, h);
      } else {
        ctx.fillStyle = placeholder;
        ctx.fillRect(x, y, edge, h);
        if (item.asset_type === "audio") {
          ctx.fillStyle = accent;
          ctx.font = Math.max(4, edge * 0.65) + "px sans-serif";
          ctx.fillText("♫", x + edge * 0.2, y + edge * 0.72, edge);
        }
      }
      if (selected.has(id)) {
        ctx.lineWidth = pitch < 12 ? 1 : 2;
        ctx.strokeStyle = id === primary ? accent : "#60a5fa";
        const inset = ctx.lineWidth / 2;
        ctx.strokeRect(x + inset, y + inset, edge - 2 * inset, h - 2 * inset);
      }
    }

    // On a zoom out most of the photos are newly exposed. Paint those
    // once. Only photos with a previous position need to move every frame.
    let frame;
    let stale = false;
    const layer = overlay.current?.getContext("2d");
    const moving = [];
    const fixed = [];
    function animate() {
      const amount = Math.max(0, 1 - (performance.now() - transition.time) / 220) ** 3;
      layer.clearRect(0, 0, width, height);
      const boxes = [];
      for (const { entry, from } of moving) {
        const box = { ...entry, left: entry.left + (from.left - entry.left) * amount,
          top: entry.top + (from.top + scroll - entry.top) * amount,
          width: entry.width + (from.width - entry.width) * amount,
          imgHeight: entry.imgHeight + (from.height - entry.imgHeight) * amount, moving: amount > 0 };
        boxes.push(box);
        draw(box, amount ? layer : ctx);
      }
      hitBoxes.current = amount ? boxes.concat(fixed) : null;
      frame = amount ? requestAnimationFrame(animate) : null;
    }

    // The anchor can adjust the scroll in a layout effect. Paint only the
    // final viewport of this commit, before the browser presents the frame.
    queueMicrotask(() => {
      if (stale) return;
      ctx.clearRect(0, 0, width, height);
      if (layer) {
        layer.canvas.width = node.width;
        layer.canvas.height = node.height;
        layer.setTransform(scale, 0, 0, scale, 0, 0);
      }
      for (const entry of entries) {
        const from = layer && transition.boxes.get(entry.item.asset_id);
        if (from) moving.push({ entry, from });
        else {
          if (layer) fixed.push(entry);
          draw(entry, ctx);
        }
      }
      if (moving.length) animate();
    });

    // Prioritise disk-cache hits across the viewport, then fill the gaps
    // from local previews. Only a single request is outstanding per gallery.
    async function load(queue, cachedOnly) {
      const batch = cachedOnly ? 4 * BATCH : BATCH;
      const edge = cachedOnly ? Math.min(size, 16) : size;
      for (let i = 0; i < queue.length && !stale; i += batch) {
        const part = queue.slice(i, i + batch).filter(({ item }) => {
          const slot = slots.get(item.asset_id);
          return !slot || (!cachedOnly && !slot.missing && slot.size < size);
        });
        if (!part.length) continue;
        const ids = part.map((e) => e.item.asset_id);
        const data = await api.yearThumbnails({ ids, size: edge, cachedOnly });
        if (!data || stale) continue;
        const sheets = await Promise.all((cachedOnly ? data : [data]).map(decode));
        if (stale) return;
        sheets.forEach((sheet, n) => {
          if (!sheet) return;
          sheet.ids = ids.slice(n * BATCH, (n + 1) * BATCH);
          cache.sheets.add(sheet);
          cache.bytes += sheet.bytes;
          sheet.ids.forEach((id, index) => {
            const missing = sheet.missing.has(index);
            if (missing && cachedOnly) return;
            const e = part[n * BATCH + index];
            slots.set(id, { sheet, index, missing, size: edge, path: e.item.preview_path, stamp: e.item.preview_updated_at, bust: bust[id] });
            if (!frame || !transition.boxes.has(id)) draw(e, ctx);
          });
        });
        prune(cache, visible);
      }
    }
    cache.loading = Promise.resolve(cache.loading).then(async () => {
      await load(quick, true);
      await load(pending, false);
    }).catch((error) => console.warn("Gallery thumbnails", error));
    return () => { stale = true; cancelAnimationFrame(frame); hitBoxes.current = null; };
  }, [bust, catalog, entries, height, hitBoxes, pitch, primary, scroll, selected, tiles, transition, width]);

  return (
    <>
      <GroupLabels groups={groups} kind={kind} />
      <canvas data-testid="contact-sheet" aria-label={t("zoom.hint")} data-pitch={pitch} ref={canvas}
        className="absolute left-0 bg-chrome text-accent" style={{ top: scroll, width, height }} />
      {transition && <canvas aria-hidden="true" ref={overlay} className="pointer-events-none absolute left-0"
        style={{ top: scroll, width, height }} />}
    </>
  );
}
