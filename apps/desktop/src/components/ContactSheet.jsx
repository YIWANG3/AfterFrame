import { memo, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import api from "../api";
import { useGraphicsBack } from "../graphicsLoss";
import { LABEL_HEIGHT, LABEL_WIDTH } from "./contactLayout";

// Sticky labels share the grid's native scroll. The next section pushes
// the previous label away at the same boundary as its photos. They stick
// inside the scroller's padding, which already clears the toolbar.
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

function matchesPreview(slot, item, bust) {
  return slot && item && slot.path === item.preview_path && slot.stamp === item.preview_updated_at
    && slot.bust === bust[item.asset_id];
}

function slotFor(cache, item, bust) {
  const slot = cache.slots.get(item.asset_id);
  return matchesPreview(slot, item, bust) ? slot : null;
}

export default function ContactSheet({ layout, entries, width, height, scroll, offset, selected, primary,
  catalog, tiles, transition, hitBoxes, bust }) {
  const { t } = useTranslation("nav");
  const canvas = useRef(null);
  const overlay = useRef(null);
  const { pitch, groups, kind } = layout;
  const size = pitch <= 6 ? 8 : pitch <= 12 ? 16 : pitch <= 24 ? 32 : pitch <= 64 ? 64 : 128;
  const visible = useMemo(() => new Map(entries.map((e) => [e.item.asset_id, e])), [entries]);
  const previews = useRef(new Map());
  const graphics = useGraphicsBack(); // drawn again where it was lost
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
    if (tiles.current?.catalog !== catalog) {
      tiles.current = { catalog, slots: new Map(), sheets: new Set(), bytes: 0 };
      previews.current.clear();
    }
    const cache = tiles.current;
    // Keep the outgoing card's pixels until its small preview arrives,
    // even if decoding takes longer than the motion.
    for (const [id, preview] of previews.current) {
      if (!matchesPreview(preview, visible.get(id)?.item, bust)) previews.current.delete(id);
    }

    function draw(e, ctx) {
      const { item, left: x, width: edge } = e;
      const y = e.top - scroll;
      const id = item.asset_id;
      const h = e.imgHeight;
      const slot = slotFor(cache, item, bust);
      const origin = transition?.boxes.get(id);
      const source = origin && origin.stamp === item.preview_updated_at && origin.path === item.preview_path
        ? origin.image : null;
      // A small disk-cache hit can arrive before the requested size.
      // Keep the sharper outgoing card until its replacement is ready.
      const ready = slot && (slot.missing || slot.size >= size);
      if (ready) previews.current.delete(id);
      else if (source?.naturalWidth && !previews.current.has(id)) {
        previews.current.set(id, { image: source, path: item.preview_path, stamp: item.preview_updated_at, bust: bust[id] });
      }
      const preview = source || previews.current.get(id)?.image;
      if (preview?.naturalWidth && (e.moving || !ready)) {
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
          top: entry.top + (from.top + offset - entry.top) * amount,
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

    cache.paint = (id) => {
      const entry = visible.get(id);
      if (entry && (!frame || !transition.boxes.has(id))) draw(entry, ctx);
    };
    return () => {
      stale = true;
      cancelAnimationFrame(frame);
      hitBoxes.current = null;
      cache.paint = null;
    };
  }, [bust, catalog, entries, height, hitBoxes, offset, pitch, primary, scroll, selected, size, tiles, transition, visible, width, graphics]);

  // Selection and animation change where to paint, not what to fetch.
  // Stop scheduling offscreen batches, but keep an outstanding response
  // for this catalog. The current painter owns all screen coordinates.
  useEffect(() => {
    const cache = tiles.current;
    if (!cache || cache.catalog !== catalog) return;
    let stale = false;
    // Prioritise disk-cache hits across the viewport, then fill the gaps
    // from local previews. Only a single request is outstanding per gallery.
    async function load(queue, cachedOnly) {
      const batch = cachedOnly ? 4 * BATCH : BATCH;
      const edge = cachedOnly ? Math.min(size, 16) : size;
      for (let i = 0; i < queue.length && !stale; i += batch) {
        const part = queue.slice(i, i + batch).filter(({ item }) => {
          if (item.asset_type === "audio") return false;
          const slot = slotFor(cache, item, bust);
          return !slot || (!cachedOnly && !slot.missing && slot.size < size);
        });
        if (!part.length) continue;
        const ids = part.map((e) => e.item.asset_id);
        const data = await api.yearThumbnails({ ids, size: edge, cachedOnly });
        if (!data || tiles.current !== cache) continue;
        const sheets = await Promise.all((cachedOnly ? data : [data]).map(decode));
        if (tiles.current !== cache) return;
        sheets.forEach((sheet, n) => {
          if (!sheet) return;
          sheet.ids = ids.slice(n * BATCH, (n + 1) * BATCH);
          cache.sheets.add(sheet);
          cache.bytes += sheet.bytes;
          sheet.ids.forEach((id, index) => {
            const missing = sheet.missing.has(index);
            if (missing && cachedOnly) return;
            const e = part[n * BATCH + index];
            cache.slots.set(id, { sheet, index, missing, size: edge, path: e.item.preview_path, stamp: e.item.preview_updated_at, bust: bust[id] });
            cache.paint?.(id);
          });
        });
        if (!stale) prune(cache, visible);
      }
    }
    cache.loading = Promise.resolve(cache.loading).then(async () => {
      if (stale) return;
      prune(cache, visible);
      const pending = entries.filter(({ item }) => {
        const slot = slotFor(cache, item, bust);
        return item.asset_type !== "audio" && (!slot || (!slot.missing && slot.size < size));
      });
      await load(pending, true);
      await load(pending, false);
    }).catch((error) => console.warn("Gallery thumbnails", error));
    return () => { stale = true; };
  }, [bust, catalog, entries, size, tiles, visible]);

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
