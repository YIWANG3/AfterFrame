// The layers' hit boxes, handles and snap lines on the stage, and the editor a text is
// typed in. What the layers look like is drawn on the stage's layer canvas (R5's C4:
// PlanCanvas's LayerCanvas), under this: a text's box holds its words laid out, and
// transparent (the canvas's lines are laid out the same way, R5's 甲1); a sticker's box is
// its picture's shape. Nothing here draws a layer: no picture, canvas, filter or mask.

import { useRef, useCallback, useState, memo, useEffect, useLayoutEffect } from "react";
import { measureTextWidthDOM, getDisplayText } from "./textState";
import { clamp } from "../../utils/math";
import SelectionHandles from "./components/SelectionHandles";
import { naturalSize } from "./doc/bindings";
import { pictureShapeOf } from "./doc/layout";
import { snapAngle, resizeRatio, snapAxis } from "./selectionMath";
import { hexToRgba } from "./render/canvasHelpers";
import { togglesSelection } from "./state/useLayerSelection";

// A sticker's shape { w, h }: its picture's, decoded (an <img> or null), and until it is
// the size it was put there with (pictureShapeOf), as the save and the layout have it.
function stickerShape(layer, picture) {
  return pictureShapeOf({ source: picture, natural: { w: layer.naturalWidth, h: layer.naturalHeight } }, { pictureSize: naturalSize });
}
const heightOver = ({ w, h }) => (w > 0 && h > 0 ? h / w : 1);

// A layer where it is drawn (R5 plan 丙4): its place and angle, and a text's size or a
// sticker's, those of `at` (the plan's layer of it, drawablesOf's); the rest its own. As
// it is without `at`.
export function shownLayer(layer, at) {
  if (!at) return layer;
  const size = layer.type === "sticker" ? { scale: at.scale ?? layer.scale } : { fontSize: at.fontSize ?? layer.fontSize };
  return { ...layer, x: at.x, y: at.y, rotation: at.rotation ?? layer.rotation, ...size };
}

// Half-width / half-height of a layer as fractions of the image rect — for
// element-to-element alignment snapping. Text is measured via the DOM (see
// measureTextWidthDOM) so the snap edges match what's actually drawn even before
// the web font loads; stickers use scale, and their picture's shape (stickerPicture).
function layerHalfFrac(layer, imageRect, stickerPicture) {
  if (!imageRect?.width) return { hw: 0, hh: 0 };
  if (layer.type === "overlay") return { hw: 0, hh: 0 };
  const s = imageRect.width / 1920; // same display scale TextCanvas renders at
  if (layer.type === "sticker") {
    const aspect = heightOver(stickerShape(layer, stickerPicture?.(layer.stickerPath) ?? null));
    const wPx = (layer.scale || 0.4) * imageRect.width;
    return { hw: (wPx / 2) / imageRect.width, hh: (wPx * aspect / 2) / imageRect.height };
  }
  const fontPx = (layer.fontSize || 0) * s;
  const weight = layer.fontWeight ?? (layer.bold ? 700 : 400);
  const displayText = getDisplayText(layer) || " ";
  const wPx = measureTextWidthDOM(displayText, { fontPx, weight, italic: layer.italic, family: layer.fontFamily, tracking: layer.tracking });
  const lineCount = displayText.split("\n").length;
  const lineH = fontPx * (layer.lineHeight ?? 1.2);
  return { hw: (wPx / 2) / imageRect.width, hh: (lineH * lineCount / 2) / imageRect.height };
}

/* Fully uncontrolled contentEditable — React.memo(() => true) prevents any
   re-render so React never touches the DOM text. Initial content is set via
   useEffect on mount; final text is read from the DOM on blur. */
const EditableDiv = memo(function EditableDiv({ initialText, style, onDone, onCancel }) {
  const ref = useRef(null);
  const enteredRef = useRef(null); // the text on entry, as it reads back from the DOM

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.textContent = initialText;
    enteredRef.current = el.innerText;
    el.focus();
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // mount only

  return (
    <div
      ref={ref}
      // plaintext-only: Enter inserts a line break as plain text (no rich
      // markup on paste either). innerText preserves those breaks as \n;
      // textContent would drop them.
      contentEditable="plaintext-only"
      suppressContentEditableWarning
      style={style}
      onBlur={(e) => {
        const text = e.currentTarget.innerText || "";
        // Left as it was entered: not an edit (and a last line break stays).
        if (text === enteredRef.current) onCancel();
        else onDone(text.replace(/\n$/, ""));
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          e.currentTarget.blur();
        }
        if (e.key === "Escape") {
          e.preventDefault();
          onCancel();
        }
      }}
    />
  );
}, () => true);

const ACCENT = "rgb(210, 160, 90)";
// A layer the pointer is over, here or on its row in the layers panel: a hint, not a
// control, so it takes no pointer.
const HOVER_OUTLINE = "1px solid rgba(210, 160, 90, 0.5)";

/**
 * Where a text's box is while it is edited: grown from the edge it is pinned to across, so
 * that edge stays where it is as the words get longer or shorter, and where the layout
 * puts the box once they are in. One turned at an angle, or pinned to its middle, grows
 * from its middle.
 * @param {object} of
 *   px: the middle of the box as editing began
 *   rotation: its angle
 *   pinned: "left" | "right" | "center" | null, the edge
 *   width: the box's, as editing began
 * @returns {{ left: number, transform: string, transformOrigin?: string }} all three
 *   together: the translate alone would move the box by half its width
 */
export function editBoxPlace({ px, rotation = 0, pinned = null, width = 0 }) {
  if ((pinned === "left" || pinned === "right") && !rotation && width > 0) {
    const fromLeft = pinned === "left";
    return {
      left: fromLeft ? px - width / 2 : px + width / 2,
      transform: `translate(${fromLeft ? "0" : "-100%"}, -50%)`,
      transformOrigin: `${pinned} center`,
    };
  }
  return { left: px, transform: `translate(-50%, -50%) rotate(${rotation}deg)`, transformOrigin: undefined };
}

export default function TextCanvas({
  layers,
  selectedIds,
  imageRect,
  onSelectionChange,
  // What a gesture changes of the layers, by id; onLayersCommit makes a step of it.
  onPatch,
  onLayersCommit = null,
  tool,
  // Told the id of the text typed in, null once none is (the layer canvas draws its
  // background only: its words are the editor's).
  onEditingChange = null,
  // Told the id of the layer its handle resizes as that begins, null once it ends (the
  // layer canvas holds a text with effects resized: R5's risk 18).
  onResizingChange = null,
  backgroundPanRect = null,
  onBackgroundPointerDown = null,
  onBackgroundDoubleClick = null,
  // The edge a layer on the artboard is pinned to across, by id ("left", "right",
  // "center"); null for one on the photo. What its box grows from as it is edited.
  pinnedSide = null,
  // The ids of the layers that are locked (layerTree.lockedIds): the pointer goes through
  // them to what is under them, and they show no handles.
  lockedIds = null,
  // The layer the pointer is over, here or on the layers panel's row, and what reports it.
  hoverId = null,
  onHover = null,
  // (path) → a sticker's picture, as the save draws it (an <img>, loading or not), or
  // null: the sticker's box is its shape.
  stickerPicture = null,
  // Where each layer is drawn, by id (R5 plan 丙4): the plan's layers as the stage and the
  // file draw them (EditorOverlay's, drawablesOf), in the same units as `layers`. A layer's
  // box is there, at its angle and size; one the plan does not draw (hidden, wholly off
  // the artboard) is where `layers` has it. What a gesture writes is of `layers`, by the
  // pointer's way from where it began (丙5).
  placed = null,
}) {
  const dragRef = useRef(null);
  const containerRef = useRef(null);
  const [editingId, setEditingId] = useState(null);
  // The edited box's edge and width as editing began: { pinned, width }.
  const [editFrom, setEditFrom] = useState(null);
  const [guides, setGuides] = useState({ x: null, y: null }); // alignment guide-line fractions, or null
  // A layer where it is drawn: its place, angle and size the plan's (`placed`).
  const shownOf = useCallback((layer) => shownLayer(layer, placed?.get(layer.id)), [placed]);

  // The layer canvas leaves out the words of the text typed in, in the commit it is.
  useLayoutEffect(() => {
    onEditingChange?.(editingId);
  }, [editingId, onEditingChange]);
  useLayoutEffect(() => () => onEditingChange?.(null), [onEditingChange]);

  const handleBgPointerDown = useCallback((e) => {
    if (e.target === e.currentTarget) {
      // Blur active contentEditable first so onBlur fires and saves the text
      if (document.activeElement?.isContentEditable) {
        document.activeElement.blur();
      }
      onSelectionChange(new Set());
      setEditingId(null);
    }
  }, [onSelectionChange]);

  const handleBackgroundPanPointerDown = useCallback((e) => {
    if (!onBackgroundPointerDown) return;
    // Blur active contentEditable first so onBlur fires and saves the text
    if (document.activeElement?.isContentEditable) {
      document.activeElement.blur();
    }
    onSelectionChange(new Set());
    setEditingId(null);
    onBackgroundPointerDown(e);
  }, [onSelectionChange, onBackgroundPointerDown]);

  const startDrag = useCallback((e, layerId, type) => {
    if (editingId === layerId || lockedIds?.has(layerId)) return; // not while editing, nor a locked one
    e.stopPropagation();
    e.preventDefault();
    const layer = layers.find((l) => l.id === layerId);
    if (!layer || !imageRect) return;

    // onSelect has just run for this pointerdown; a shift- or cmd-click added the
    // layer to the selection and must not be collapsed back to a single one
    // here (this closure's selectedIds predates that add).
    if (!selectedIds.has(layerId) && !togglesSelection(e)) {
      onSelectionChange(new Set([layerId]));
    }

    const startX = e.clientX;
    const startY = e.clientY;

    // Alignment targets: the OTHER layers' left/center/right (+ canvas 0/0.5/1),
    // computed once at drag start (they don't move during the drag). Where they are drawn,
    // as the dragged one is (`placed`): the line is where the boxes meet on screen.
    const shown = shownOf(layer);
    const half = layerHalfFrac(shown, imageRect, stickerPicture);
    const targetsX = [0, 0.5, 1];
    const targetsY = [0, 0.5, 1];
    for (const l of layers) {
      if (l.id === layerId || l.type === "overlay") continue;
      const other = shownOf(l);
      const h = layerHalfFrac(other, imageRect, stickerPicture);
      targetsX.push(other.x - h.hw, other.x, other.x + h.hw);
      targetsY.push(other.y - h.hh, other.y, other.y + h.hh);
    }

    dragRef.current = {
      type,
      layerId,
      layerType: layer.type || "text",
      startX,
      startY,
      origX: layer.x,
      origY: layer.y,
      // Where it is drawn as the drag begins, and about what it turns and grows.
      shownX: shown.x,
      shownY: shown.y,
      origRotation: layer.rotation,
      origFontSize: layer.fontSize,
      origScale: layer.scale,
      half, targetsX, targetsY,
    };

    const onMove = (me) => {
      const drag = dragRef.current;
      if (!drag) return;
      const dx = me.clientX - drag.startX;
      const dy = me.clientY - drag.startY;
      // A press may come with a pointermove that goes nowhere: not a drag, so
      // it must not snap the layer or round its size.
      if (!drag.moved && !dx && !dy) return;
      drag.moved = true;

      if (drag.type === "move") {
        // Where it is drawn, moved with the pointer, then snapped there: the dragged layer's
        // left/center/right edges snap to other layers' edges/centers (and the canvas's).
        // What is written is the layer's own place moved as far (丙5).
        let nx = drag.shownX + dx / imageRect.width;
        let ny = drag.shownY + dy / imageRect.height;
        const sx = snapAxis(nx, drag.half.hw, drag.targetsX, 6 / imageRect.width);
        const sy = snapAxis(ny, drag.half.hh, drag.targetsY, 6 / imageRect.height);
        if (sx) nx = sx.center;
        if (sy) ny = sy.center;
        setGuides({ x: sx ? sx.line : null, y: sy ? sy.line : null });
        onPatch({ [drag.layerId]: { x: drag.origX + (nx - drag.shownX), y: drag.origY + (ny - drag.shownY) } });
      } else if (drag.type === "rotate") {
        const cx = imageRect.x + drag.shownX * imageRect.width;
        const cy = imageRect.y + drag.shownY * imageRect.height;
        const startAngle = Math.atan2(drag.startY - cy, drag.startX - cx);
        const curAngle = Math.atan2(me.clientY - cy, me.clientX - cx);
        const deg = snapAngle(drag.origRotation + ((curAngle - startAngle) * 180) / Math.PI);
        onPatch({ [drag.layerId]: { rotation: deg } });
      } else if (drag.type === "resize") {
        // Use distance from layer center: pulling pointer AWAY from center
        // grows the layer (regardless of which handle was grabbed); pushing
        // toward center shrinks it.
        const cx = imageRect.x + drag.shownX * imageRect.width;
        const cy = imageRect.y + drag.shownY * imageRect.height;
        const ratio = resizeRatio({ x: cx, y: cy }, { x: drag.startX, y: drag.startY }, { x: me.clientX, y: me.clientY });

        // The limits reach as far as the size the drag began with: a crop
        // with margins can show one past them, and the first move must not
        // pull it in.
        if (drag.layerType === "sticker") {
          const newScale = clamp(drag.origScale * ratio, Math.min(0.02, drag.origScale), Math.max(2.0, drag.origScale));
          onPatch({ [drag.layerId]: { scale: newScale } });
        } else {
          const newSize = clamp(Math.round(drag.origFontSize * ratio), Math.min(8, drag.origFontSize), Math.max(2000, drag.origFontSize));
          onPatch({ [drag.layerId]: { fontSize: newSize } });
        }
      }
    };

    if (type === "resize") onResizingChange?.(layerId);
    const onUp = () => {
      if (type === "resize") onResizingChange?.(null);
      dragRef.current = null;
      setGuides({ x: null, y: null });
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      // Land the whole drag as a SINGLE history entry (onMove only applied live).
      // A no-op click dedups away in the history layer.
      onLayersCommit?.();
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }, [layers, shownOf, selectedIds, imageRect, onSelectionChange, onPatch, onLayersCommit, onResizingChange, editingId, lockedIds, stickerPicture]);

  // `width`: the box's, measured as it is double-clicked, before the words are in an
  // editor of their own.
  const handleDoubleClick = useCallback((layerId, width = 0) => {
    setEditingId(layerId);
    setEditFrom({ pinned: pinnedSide?.(layerId) ?? null, width });
    onSelectionChange(new Set([layerId]));
  }, [onSelectionChange, pinnedSide]);

  const handleEditBlur = useCallback((layerId, newText) => {
    setEditingId(null);
    if (newText !== undefined) {
      onPatch({ [layerId]: { text: newText } });
      onLayersCommit?.(); // text edit is one undoable step
    }
  }, [onPatch, onLayersCommit]);

  // The tools that edit layers on the canvas: Properties, Text and Frame.
  if ((tool !== "inspect" && tool !== "text" && tool !== "frame") || !imageRect) return null;

  const scale = imageRect.width / 1920;

  return (
    <div
      ref={containerRef}
      className="absolute inset-0"
      style={{ zIndex: 15 }}
      onPointerDown={handleBgPointerDown}
    >
      {backgroundPanRect && onBackgroundPointerDown ? (
        <div
          data-editor-photo-pan-hotspot="true"
          className="absolute"
          style={{
            left: `${backgroundPanRect.x}px`,
            top: `${backgroundPanRect.y}px`,
            width: `${backgroundPanRect.width}px`,
            height: `${backgroundPanRect.height}px`,
            cursor: "grab",
            zIndex: 0,
          }}
          onPointerDown={handleBackgroundPanPointerDown}
          onDoubleClick={onBackgroundDoubleClick || undefined}
        />
      ) : null}
      {layers.map((own) => {
        // A wash has no box: the photo under it is panned and double-clicked through it.
        if (own.type === "overlay") return null;
        const layer = shownOf(own);
        // Image-relative coords inside the per-layer wrapper
        const px = layer.x * imageRect.width;
        const py = layer.y * imageRect.height;
        const isSelected = selectedIds.has(layer.id);
        const wrapperStyle = {
          position: "absolute",
          // Every layer owns an equal-level stacking context: DOM/array order is the only
          // order its box is hit in.
          zIndex: 1,
          left: `${imageRect.x}px`,
          top: `${imageRect.y}px`,
          width: `${imageRect.width}px`,
          height: `${imageRect.height}px`,
          overflow: "visible",
          // The wrapper covers the full image rect, and is transparent: without `none`,
          // the topmost wrapper would swallow clicks on text layers below it. Inner layer
          // els re-enable pointer events explicitly.
          pointerEvents: "none",
        };

        const onSelect = (e) => {
          e.stopPropagation();
          if (togglesSelection(e)) {
            const next = new Set(selectedIds);
            next.has(layer.id) ? next.delete(layer.id) : next.add(layer.id);
            onSelectionChange(next);
          } else if (!selectedIds.has(layer.id)) {
            onSelectionChange(new Set([layer.id]));
          }
        };

        const locked = !!lockedIds?.has(layer.id);
        const hovered = hoverId === layer.id && !isSelected;
        const hover = onHover && {
          onPointerEnter: () => onHover(layer.id, true),
          onPointerLeave: () => onHover(layer.id, false),
        };

        return (
          <div
            key={layer.id}
            data-editor-layer-wrapper={layer.id}
            data-layer-locked={locked ? "true" : undefined}
            className={locked ? "[&_*]:!pointer-events-none" : undefined}
            style={wrapperStyle}
          >
            {layer.type === "sticker" ? (
              <StickerLayerEl
                layer={layer}
                px={px}
                py={py}
                imageWidth={imageRect.width}
                picture={stickerPicture?.(layer.stickerPath) ?? null}
                isSelected={isSelected}
                locked={locked}
                hovered={hovered}
                hover={hover}
                onDragStart={(e, type) => startDrag(e, layer.id, type)}
                onSelect={onSelect}
              />
            ) : (
              <TextLayerEl
                layer={layer}
                fontSize={layer.fontSize * scale}
                scale={scale}
                px={px}
                py={py}
                isSelected={isSelected}
                locked={locked}
                hovered={hovered}
                hover={hover}
                isEditing={editingId === layer.id}
                editFrom={editingId === layer.id ? editFrom : null}
                onDragStart={(e, type) => startDrag(e, layer.id, type)}
                onDoubleClick={(width) => handleDoubleClick(layer.id, width)}
                onEditBlur={(text) => handleEditBlur(layer.id, text)}
                onSelect={onSelect}
              />
            )}
          </div>
        );
      })}
      {/* Alignment guide lines — at the snapped fraction (element edge/center or canvas). */}
      {guides.x != null && (
        <div data-snap-guide="x" style={{ position: "absolute", zIndex: 2, left: imageRect.x + imageRect.width * guides.x, top: imageRect.y, width: 1, height: imageRect.height, backgroundColor: ACCENT, opacity: 0.7, pointerEvents: "none" }} />
      )}
      {guides.y != null && (
        <div data-snap-guide="y" style={{ position: "absolute", zIndex: 2, left: imageRect.x, top: imageRect.y + imageRect.height * guides.y, width: imageRect.width, height: 1, backgroundColor: ACCENT, opacity: 0.7, pointerEvents: "none" }} />
      )}
    </div>
  );
}

// A text's words laid out as the page lays them out: the box's size, the layer canvas's
// lines (R5's 甲1, B). Nothing of how they look.
function textLayout(layer, fontSize) {
  return {
    fontFamily: `"${layer.fontFamily}", sans-serif`,
    fontSize: `${fontSize}px`,
    fontStyle: layer.italic ? "italic" : "normal",
    fontWeight: layer.fontWeight ?? (layer.bold ? 700 : 400),
    // pre: no wrapping, but \n renders as a line break (multi-line layers).
    whiteSpace: "pre",
    lineHeight: layer.lineHeight ?? 1.2,
    letterSpacing: `${(layer.tracking ?? 0) * fontSize}px`,
    textAlign: layer.align,
  };
}

// How the words typed in look in the editor, as they did on the stage before R5 drew them
// on a canvas: the editor is opaque until R5's C5 (the layer canvas leaves out the words
// of the text typed in; it draws its background).
function typedLook(layer, fontSize, scale) {
  let color = hexToRgba(layer.fillColor, (layer.fillOpacity ?? 100) / 100);
  let backgroundImage = "none";
  let webkitBackgroundClip = "unset";
  let webkitTextFillColor = "unset";

  if (layer.fillMode === "gradient") {
    const angle = layer.gradientAngle;
    const fromAlpha = (layer.gradientFromOpacity ?? 100) / 100;
    const toAlpha = (layer.gradientToOpacity ?? 100) / 100;
    backgroundImage = `linear-gradient(${angle}deg, ${hexToRgba(layer.gradientFrom, fromAlpha)}, ${hexToRgba(layer.gradientTo, toAlpha)})`;
    webkitBackgroundClip = "text";
    webkitTextFillColor = "transparent";
    color = "transparent";
  }

  const shadowParts = layer.shadow
    ? `${layer.shadowX * scale}px ${layer.shadowY * scale}px ${layer.shadowBlur * scale}px ${hexToRgba(layer.shadowColor, layer.shadowOpacity / 100)}`
    : null;
  // CSS text-shadow paints UNDER the foreground glyph fill, but with
  // background-clip: text + transparent foreground (gradient fill) the shadow
  // can show through the transparent areas. drop-shadow operates on the actual
  // rendered output, so it always paints behind the gradient text.
  const useDropShadow = layer.fillMode === "gradient" && shadowParts;
  // Outer glow — stacked zero-offset drop-shadows on the glyph silhouette
  // (works for solid and gradient fills alike).
  const glowFilter = layer.glow
    ? Array.from({ length: layer.glowIntensity ?? 2 }, () =>
        `drop-shadow(0px 0px ${(layer.glowBlur ?? 24) * scale}px ${hexToRgba(layer.glowColor || "#ffd76a", (layer.glowOpacity ?? 80) / 100)})`
      ).join(" ")
    : null;

  const strokeWidth = layer.strokeEnabled && layer.strokeWidth > 0
    ? layer.strokeWidth * scale : 0;

  const decorations = [layer.underline && "underline", layer.strikethrough && "line-through"].filter(Boolean);
  const hasDecoration = decorations.length > 0;

  return {
    ...textLayout(layer, fontSize),
    color,
    backgroundImage,
    WebkitBackgroundClip: webkitBackgroundClip,
    WebkitTextFillColor: webkitTextFillColor,
    textShadow: !useDropShadow && shadowParts ? shadowParts : "none",
    filter: [glowFilter, useDropShadow ? `drop-shadow(${shadowParts})` : null].filter(Boolean).join(" ") || undefined,
    opacity: layer.opacity / 100,
    textDecorationLine: hasDecoration ? decorations.join(" ") : "none",
    // Always set an explicit color: in gradient mode `color` becomes "transparent",
    // which would also make text-decoration invisible if it inherits from color.
    textDecorationColor: hasDecoration
      ? (layer.fillMode === "gradient"
          ? (layer.gradientFrom || "#ffffff")
          : layer.fillColor)
      : undefined,
    textDecorationThickness: hasDecoration ? `${Math.max(2, fontSize * 0.04)}px` : undefined,
    textUnderlineOffset: layer.underline ? `${Math.max(2, fontSize * 0.06)}px` : undefined,
    paintOrder: strokeWidth > 0 ? "stroke fill" : undefined,
    WebkitTextStrokeWidth: strokeWidth > 0 ? `${strokeWidth * 2}px` : undefined,
    // A gradient's stroke is the layer canvas's alone (CSS has none); the editor's in its
    // colour, transparent.
    WebkitTextStrokeColor: strokeWidth > 0
      ? (layer.strokeMode === "gradient" ? "transparent" : layer.strokeColor)
      : undefined,
  };
}

function TextLayerEl({
  layer, fontSize, scale, px, py, isSelected, locked = false, hovered = false, hover = null, isEditing, editFrom = null,
  onDragStart, onDoubleClick, onEditBlur, onSelect,
}) {
  const boxRef = useRef(null);
  const place = editBoxPlace({ px, rotation: layer.rotation || 0, ...(isEditing ? editFrom : null) });

  return (
    <div
      ref={boxRef}
      style={{
        position: "absolute",
        left: `${place.left}px`,
        top: `${py}px`,
        transform: place.transform,
        transformOrigin: place.transformOrigin,
        cursor: isEditing ? "text" : "move",
        userSelect: isEditing ? "text" : "none",
        zIndex: isSelected ? 2 : 1,
        outline: hovered ? HOVER_OUTLINE : undefined,
        // Re-enable pointer events; the parent wrapper sets pointerEvents: none
        // so clicks pass through transparent areas to layers below.
        pointerEvents: "auto",
      }}
      {...hover}
      onPointerDown={(e) => {
        if (isEditing) { e.stopPropagation(); return; }
        onSelect(e);
        onDragStart(e, "move");
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onDoubleClick(boxRef.current?.offsetWidth ?? 0);
      }}
    >
      {isEditing ? (
        <EditableDiv
          key={layer.id}
          initialText={layer.text || ""}
          style={{
            ...typedLook(layer, fontSize, scale),
            outline: "none",
            minWidth: "1em",
            pointerEvents: "auto",
            caretColor: ACCENT,
            position: "relative",
            zIndex: 1,
          }}
          onDone={(text) => onEditBlur(text)}
          onCancel={() => onEditBlur(undefined)}
        />
      ) : (
        // The words, laid out and not drawn: the layer canvas draws them.
        <div style={{ ...textLayout(layer, fontSize), color: "transparent", pointerEvents: "none", position: "relative", zIndex: 1 }}>
          {getDisplayText(layer) || " "}
        </div>
      )}

      {isSelected && !isEditing && !locked && (
        <SelectionHandles onResizeStart={(e) => onDragStart(e, "resize")} onRotateStart={(e) => onDragStart(e, "rotate")} />
      )}
    </div>
  );
}

// The picture once it can be drawn, else null; rendered again when it can.
function useDecoded(picture) {
  const [, setDecoded] = useState(0);
  const ready = !!picture?.complete && picture.naturalWidth > 0;
  useEffect(() => {
    if (!picture || ready) return undefined;
    let live = true;
    picture.decode?.().then(() => { if (live) setDecoded((n) => n + 1); }, () => {});
    return () => { live = false; };
  }, [picture, ready]);
  return ready ? picture : null;
}

// A sticker's box: as wide as it is drawn, its picture's shape (the decoded picture's,
// until then the one it was put there with), turned. The layer canvas draws it, under; its
// handles and the hover outline are not faded or blurred with it (R5's 乙5).
function StickerLayerEl({ layer, px, py, imageWidth, picture = null, isSelected, locked = false, hovered = false, hover = null, onDragStart, onSelect }) {
  const decoded = useDecoded(picture);
  const widthPx = (layer.scale || 0.4) * imageWidth;
  const heightPx = widthPx * heightOver(stickerShape(layer, decoded));

  return (
    <div
      style={{
        position: "absolute",
        left: `${px}px`,
        top: `${py}px`,
        width: `${widthPx}px`,
        height: `${heightPx}px`,
        transform: `translate(-50%, -50%) rotate(${layer.rotation || 0}deg)`,
        cursor: "move",
        userSelect: "none",
        zIndex: isSelected ? 2 : 1,
        outline: hovered ? HOVER_OUTLINE : undefined,
        pointerEvents: "auto",
      }}
      {...hover}
      onPointerDown={(e) => {
        onSelect(e);
        onDragStart(e, "move");
      }}
    >
      {isSelected && !locked && <SelectionHandles onResizeStart={(e) => onDragStart(e, "resize")} onRotateStart={(e) => onDragStart(e, "rotate")} />}
    </div>
  );
}
