import { useEffect, useLayoutEffect, useRef, useState } from "react";
import api from "../api";
import { useTranslation } from "react-i18next";
import { Star, AlertTriangle, Link2, UserRoundX, UserRoundPen, Images, Flag, MapPinOff, Pencil, ScanSearch, Unlink, RefreshCw } from "lucide-react";
import { FlagOff } from "../ui/washedIcons";
import { shortcutLabel, useShortcuts } from "../shortcuts/store";
import { fileName, formatDuration, escapePathLabel, formatBytes, formatTimestamp, localFileUrl, formatShutterSpeed, formatAperture, formatFocalLength, formatISO, displaySize } from "../utils/format";
import { parentDir } from "../utils/pathParts";
import { compassLabel, coordinatesLabel, placeLabel } from "../utils/place";
import AudioArtwork from "./AudioArtwork";
import { AuditionButton } from "./AuditionControl";
import { confirm, timesClosed } from "./confirm";
import AnnotationsSection from "./AnnotationsSection";
import TagsSection from "./TagsSection";
import LocalTextSection from "./inspector/LocalTextSection";
import DescriptionSection from "./DescriptionSection";
import FaceCrop from "./FaceCrop";
import FaceMenu from "./FaceMenu";
import NamePersonPopover from "./NamePersonPopover";
import PersonPickerPopover from "./PersonPickerPopover";
import EditedFrom from "./inspector/EditedFrom";
import { DetailRow, Section } from "./inspector/InspectorPrimitives";
import { Button, cx } from "../ui";
import { folderName } from "./diskFolderTree";

function StarRating({ value = 0, onChange }) {
  const [hover, setHover] = useState(0);
  const display = hover || value;
  return (
    <div className="flex gap-0.5" data-testid="inspector-rating" data-value={value} onMouseLeave={() => setHover(0)}>
      {[1, 2, 3, 4, 5].map((i) => (
        <button
          key={i}
          type="button"
          className="p-0.5 transition-colors"
          onMouseEnter={() => setHover(i)}
          onClick={() => onChange?.(i === value ? 0 : i)}
        >
          <Star
            className={`h-4 w-4 ${i <= display ? "fill-[rgb(225,180,105)] text-[rgb(225,180,105)]" : "text-muted2/40 hover:text-muted2/60"}`}
          />
        </button>
      ))}
    </div>
  );
}

// Pick / reject, as Lightroom's flags: clicking the one that is on clears it.
function FlagControl({ value, onChange }) {
  const { t } = useTranslation("inspector");
  useShortcuts();
  const current = value === 1 ? "pick" : value === -1 ? "reject" : "none";
  const buttons = [
    { flag: "pick", icon: Flag, on: "bg-white/90 text-black/80", key: "flag.pick" },
    { flag: "reject", icon: FlagOff, on: "bg-[#ff8a80]/20 text-[#ff8a80]", key: "flag.reject" },
  ];
  return (
    <div className="flex gap-1" data-testid="inspector-flag" data-value={current}>
      {buttons.map(({ flag, icon: Icon, on, key }) => {
        const active = current === flag;
        const keys = shortcutLabel(key);
        return (
          <button
            key={flag}
            type="button"
            aria-pressed={active}
            data-flag-button={flag}
            title={keys ? `${t(`flag.${flag}`)} (${keys})` : t(`flag.${flag}`)}
            onClick={() => onChange?.(active ? "none" : flag)}
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] transition-colors ${active ? on : "text-muted2 hover:bg-hover hover:text-text"}`}
          >
            <Icon className={`h-3 w-3 ${active && flag === "pick" ? "fill-current" : ""}`} />
            {t(`flag.${flag}`)}
          </button>
        );
      })}
    </div>
  );
}

// `idAttribute`: the Similar strip names its asset under another attribute,
// since it shows for most photos and a bare [data-asset-id=…] (the gallery's
// cards, which tests and the agent bridge look up) must stay one element.
function ThumbnailStrip({ items, icon: Icon, onSelect, testId, idAttribute = "data-asset-id" }) {
  if (!items?.length) return null;
  return (
    <div className="mt-1.5 flex flex-wrap gap-1">
      {items.map((item) => (
        <button
          key={item.asset_id}
          type="button"
          data-testid={testId}
          {...{ [idAttribute]: item.asset_id }}
          className="group relative h-12 w-12 shrink-0 overflow-hidden rounded-app bg-black transition-all hover:ring-2 hover:ring-accent/50"
          onClick={() => onSelect?.(item.asset_id)}
          title={item.stem}
        >
          {item.preview_path ? (
            <img src={localFileUrl(item.preview_path)} alt={item.stem} className="h-full w-full object-cover" loading="lazy" />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-[8px] text-muted2">—</div>
          )}
          {Icon ? (
            <div className="absolute bottom-0.5 right-0.5 rounded bg-black/50 p-0.5">
              <Icon className="h-2 w-2 text-white/60" />
            </div>
          ) : null}
        </button>
      ))}
    </div>
  );
}

// The photo's dominant colours as a row of dots in a pill, most prominent
// first (Eagle's form). A dot is a filter: click it to find photos with
// that colour.
function PaletteStrip({ colors, onPick }) {
  const { t } = useTranslation("inspector");
  if (!Array.isArray(colors) || colors.length === 0) return null;
  return (
    <div className="mb-4 flex justify-center">
      <div className="flex items-center gap-1 rounded-full bg-app/70 px-2 py-1.5" data-testid="inspector-palette">
        {colors.map((swatch) => (
          <button
            key={swatch.hex}
            type="button"
            title={t("colors.swatch", { hex: swatch.hex.toUpperCase(), share: Math.round((swatch.share || 0) * 100) })}
            onClick={() => onPick?.(swatch.hex)}
            data-swatch={swatch.hex}
            style={{ background: swatch.hex }}
            className="h-5 w-5 rounded-full transition-transform hover:scale-110"
          />
        ))}
      </div>
    </div>
  );
}

// The photos that look like the shown one (the look-alike index): a strip
// of up to eight, nearest first, only those that look close (another frame
// of the burst, the same spot again), so often fewer and sometimes none.
// Nothing while the index has not seen the photo yet (it fills in after the
// visual job runs).
function SimilarStrip({ assetId, onSelect }) {
  const { t } = useTranslation("inspector");
  const [items, setItems] = useState([]);
  useEffect(() => {
    let live = true;
    setItems([]);
    if (!assetId || !api.has("findSimilar")) return undefined;
    api.findSimilar({ assetId, limit: 8, closeOnly: true })
      .then((result) => { if (live) setItems(result?.similar || []); })
      .catch(() => { if (live) setItems([]); });
    return () => { live = false; };
  }, [assetId]);
  if (!items.length) return null;
  return (
    <div className="mt-2" data-testid="inspector-similar">
      <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted2">{t("sections.similar")}</div>
      <ThumbnailStrip items={items} icon={ScanSearch} onSelect={onSelect} testId="similar-asset" idAttribute="data-similar-asset-id" />
    </div>
  );
}

// `variant`: "lightbox" is the pane beside the photo in the lightbox. The
// photo itself is on screen there, so the preview and what is read off it
// (palette, faces) are left out, as are the strips that lead to another photo
// and the blocks about the file's place in the catalog; what was shot, and
// when, comes before what was written about it.

// Chromium also sends a click after selecting text inside a button. Keep
// the selection without following the path, opening the map or editing.
function ignoreSelectionClick(event) {
  if (!event.detail) return;
  const button = event.target.closest("button");
  const selection = window.getSelection();
  if (button && selection && !selection.isCollapsed && selection.containsNode(button, true)) {
    event.stopPropagation();
  }
}

// Relink's question, after the one the other Inspector (the sidebar's, the lightbox's) has
// open: it would take its place. `since` is timesClosed() when Relink was pressed.
let lastAsked = Promise.resolve();
function askInTurn(question, since) {
  lastAsked = lastAsked.then(() => timesClosed() === since && confirm(question));
  return lastAsked;
}

export default function Inspector({ variant = "panel", detail, onOpenFolder, onRatingChange, onFlagChange, onDescriptionChange, onAnnotated, onRequestAnnotation, onReadText, onRemoveText, readingText, onSelectAsset, onTagFilter, onColorFilter, onRelinked, onRawSourceChanged, rawLinks, onOpenPersonGroup, onPeopleChanged, onJumpToLocation, onLocationChanged, onSetLocation, onClearLocation, onAudition, pushToast, editedFrom, onEdit }) {
  const { t, i18n } = useTranslation("inspector");
  const [relinking, setRelinking] = useState(false);
  const [decidingSource, setDecidingSource] = useState(false);
  const [hoveredFaceId, setHoveredFaceId] = useState(null);
  const [namingFace, setNamingFace] = useState(null); // { face, anchorRect, namedGroups }
  const [faceMenu, setFaceMenu] = useState(null); // { face, x, y }
  const [pickingFace, setPickingFace] = useState(null); // { face, anchorRect }
  const currentAssetId = detail?.asset_id || detail?.image_path || null;

  useEffect(() => {
    setHoveredFaceId(null);
    setNamingFace(null);
    setFaceMenu(null);
    setPickingFace(null);
  }, [currentAssetId]);

  async function openFaceNaming(face, anchorRect) {
    let namedGroups = [];
    try {
      const groups = await api.listPeopleGroups() || [];
      const subject = face.subject || "person";
      namedGroups = groups.filter((group) => group.name?.trim() && (group.subject || "person") === subject);
    } catch { /* suggestions are optional; naming still works */ }
    setNamingFace({ face, anchorRect, namedGroups });
  }

  async function applyPeopleChange(action, failTitle) {
    try {
      await action();
      onPeopleChanged?.();
    } catch (err) {
      pushToast?.({ title: failTitle, message: err?.message || String(err), ttl: 6000, tone: "error" });
      throw err;
    }
  }

  // A RAW source "Add RAW Sources" left to confirm: yes, or not this one
  // (the photo then moves on to its next candidate, or to none).
  async function decideRawSource(confirm) {
    if (!detail?.image_path || !detail?.raw_asset_id || decidingSource) return;
    setDecidingSource(true);
    try {
      if (confirm) await api.confirmRawSource(detail.image_path, detail.raw_asset_id);
      else await api.rejectRawSource(detail.image_path, detail.raw_asset_id);
      onRawSourceChanged?.();
    } catch (err) {
      pushToast?.({ title: t("rawSource.failed"), message: err?.message || String(err), ttl: 6000, tone: "error" });
    } finally {
      setDecidingSource(false);
    }
  }

  // The photo shown, or the picture its edit is on.
  async function handleRelink(assetId) {
    if (!assetId || relinking) return;
    setRelinking(true);
    const since = timesClosed();
    try {
      let res = await api.relinkAsset({ assetId });
      if (res?.status === "fingerprint_mismatch") {
        const proceed = await askInTurn({
          title: t("missing.mismatchTitle"), message: t("missing.mismatchMessage"),
          confirmLabel: t("missing.relink"), cancelLabel: t("common:actions.cancel"),
        }, since);
        if (!proceed) return;
        res = await api.relinkAsset({
          assetId,
          newPath: res.candidate_path,
          force: true,
        });
      }
      if (res?.status === "relinked") {
        pushToast?.({ title: t("toast.relinked"), message: t("toast.relinkedMsg"), ttl: 4000 });
        onRelinked?.();
      } else if (res?.status === "path_in_use") {
        pushToast?.({ title: t("toast.relinkFailed"), message: t("toast.relinkPathInUse"), ttl: 6000, tone: "error" });
      } else if (res && res.status !== "cancelled") {
        pushToast?.({ title: t("toast.relinkFailed"), message: String(res.status || "Unknown error"), ttl: 6000, tone: "error" });
      }
    } catch (err) {
      pushToast?.({ title: t("toast.relinkFailed"), message: err?.message || String(err), ttl: 6000, tone: "error" });
    } finally {
      setRelinking(false);
    }
  }

  const lightbox = variant === "lightbox";
  // "Edited from …" keeps its place until it is known whether this photo has one too: the pane
  // doesn't go up and down again with each edit paged to.
  const editedFromRef = useRef(null);
  const editedFromHeight = useRef("0px");
  useLayoutEffect(() => {
    if (!detail?.partial) editedFromHeight.current = editedFromRef.current ? getComputedStyle(editedFromRef.current).height : "0px";
  });

  // A photo picked that isn't among the rows yet has only its ID until its details are read.
  const isBlank = detail?.partial && !detail.image_path;
  if (!detail || isBlank) {
    if (lightbox || isBlank) return <aside className={cx("h-full", !lightbox && "bg-chrome")} data-inspector-variant={variant} aria-busy={isBlank || undefined} />;
    return (
      <aside className="flex h-full items-center justify-center overflow-y-auto bg-chrome px-4">
        <div className="text-center">
          <div className="text-[12px] text-muted">{t("selectAsset")}</div>
        </div>
      </aside>
    );
  }

  // `partial`: what the grid's row knows, until the details are read (hooks/useShownDetail.js).
  // The rest is left empty or out, not said to be none; a row of the contact sheet (`indexed`)
  // has little.
  const { partial } = detail;
  const isIndexed = partial && detail.indexed;
  const unknown = isIndexed ? "" : t("unknown");
  const none = isIndexed ? "" : "—";
  const missing = detail.exists_on_disk === false;
  const previewPath = detail.image_preview_path || detail.raw_preview_path;
  const imageMeta = detail.image_metadata || {};
  const rawMeta = detail.raw_metadata || {};
  const imageName = fileName(detail.image_path);
  const formatValue = (detail.image_path || "").split(".").pop()?.toUpperCase() || t("unknown");
  // As the photo shows (an upright shot is stored as landscape pixels).
  const shown = displaySize(detail);
  const dimensions = shown.width && shown.height ? `${shown.width} × ${shown.height}` : unknown;
  const fileSize = formatBytes(imageMeta.file_size || imageMeta.size_bytes) || unknown;

  // The catalog's rating only. Import already seeded it from the stars the
  // file carries; falling back to those here brought them back on a clear.
  const rating = Number(detail.app_rating ?? 0);
  const gps = compassLabel(
    rawMeta.gps_latitude ?? imageMeta.gps_latitude,
    rawMeta.gps_longitude ?? imageMeta.gps_longitude,
  );

  const exposureMeta = rawMeta.capture_time ? rawMeta : imageMeta;
  const aperture = formatAperture(exposureMeta.aperture);
  const shutter = formatShutterSpeed(exposureMeta.shutter_speed);
  const iso = formatISO(exposureMeta.iso);
  const focal = formatFocalLength(exposureMeta.focal_length);
  const hasExposure = aperture || shutter || iso || focal;

  const isAudio = detail.asset_type === "audio";
  const isVideo = detail.asset_type === "video";
  const duration = imageMeta.duration > 0 ? formatDuration(imageMeta.duration) : null;
  const videoFps = imageMeta.fps ? `${Math.round(Number(imageMeta.fps))} fps` : null;
  const videoCodec = imageMeta.codec ? String(imageMeta.codec).toUpperCase() : null;

  // People and the cats and dogs the pet model found, in one list.
  const peopleSection = detail.people?.has_face || detail.people?.pet_count > 0 ? (
    <Section title={t("sections.people")}>
      <div className="space-y-1 py-1" onMouseLeave={() => setHoveredFaceId(null)}>
        {detail.people.faces.map((face) => {
          const named = !!face.name?.trim();
          const grouped = !!face.group_id;
          const pet = face.subject === "cat" || face.subject === "dog";
          return (
            <button
              key={face.face_id}
              type="button"
              disabled={!grouped}
              onMouseEnter={() => setHoveredFaceId(face.face_id)}
              onClick={(e) => {
                if (!grouped) return;
                if (named) onOpenPersonGroup?.({ group_id: face.group_id, name: face.name });
                else void openFaceNaming(face, e.currentTarget.getBoundingClientRect());
              }}
              onContextMenu={(e) => {
                if (!grouped) return;
                e.preventDefault();
                setFaceMenu({ face, x: e.clientX, y: e.clientY, anchorRect: e.currentTarget.getBoundingClientRect() });
              }}
              title={named ? t("people.openPerson", { name: face.name }) : (grouped ? t("people.addName") : undefined)}
              className={[
                "flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[11px] transition",
                grouped ? "hover:bg-hover" : "opacity-55",
              ].join(" ")}
            >
              <FaceCrop
                src={previewPath ? localFileUrl(previewPath) : null}
                bbox={face.bounding_box}
                size={26}
                className="shrink-0 rounded-full border border-border/50"
              />
              <span className={`min-w-0 flex-1 truncate ${named ? "select-text text-text" : "text-muted"}`}>
                {named ? face.name : (grouped ? t("people.addName") : t(pet ? "people.unrecognizedPet" : "people.unrecognized"))}
              </span>
              {pet && (
                <span data-testid="inspector-pet-species" className="shrink-0 text-[10px] text-muted2">{t(`people.${face.subject}`)}</span>
              )}
              {face.quality === "low" && (
                <span className="shrink-0 text-[10px] text-muted2">{t("people.lowQuality")}</span>
              )}
            </button>
          );
        })}
      </div>
    </Section>
  ) : null;

  const propertiesSection = (
    <Section title={t("sections.properties")}>
      <DetailRow label={t("rows.rating")} control>
        <StarRating
          value={rating}
          onChange={(next) => onRatingChange?.(next)}
        />
      </DetailRow>
      <DetailRow label={t("rows.flag")} control>
        <FlagControl value={detail.app_flag} onChange={(next) => onFlagChange?.(next)} />
      </DetailRow>
      {!isAudio && <DetailRow label={t("rows.dimensions")}>{dimensions}</DetailRow>}
      {isAudio && imageMeta.title && <DetailRow label={t("rows.track")}>{imageMeta.title}</DetailRow>}
      {isAudio && imageMeta.artist && <DetailRow label={t("rows.artist")}>{imageMeta.artist}</DetailRow>}
      {(isAudio || isVideo) && duration ? <DetailRow label={t("rows.duration")}>{duration}</DetailRow> : null}
      <DetailRow label={t("rows.size")}>{fileSize}</DetailRow>
      <DetailRow label={t("rows.type")}>{formatValue}</DetailRow>
      {isVideo && videoCodec ? (
        <DetailRow label={t("rows.codec")}>{videoCodec}{videoFps ? ` · ${videoFps}` : ""}</DetailRow>
      ) : null}
    </Section>
  );

  const descriptionSection = (
    <DescriptionSection
      assetId={detail.asset_id}
      isKnown={!isIndexed}
      description={detail.description}
      source={detail.description_source}
      aiCaption={detail.ai_caption}
      onSave={(text) => onDescriptionChange?.(detail.asset_id, text)}
    />
  );

  const tagsSection = (
    <TagsSection assetId={detail.asset_id} onTagClick={onTagFilter} pushToast={pushToast} />
  );

  const annotationsSection = (
    <AnnotationsSection
      onRequestAnnotation={onRequestAnnotation}
      assetId={detail.asset_id}
      // The 512 px preview first, as batch annotation does: the model gets 512 px
      // either way, and the original may be a RAW, a 100 MP file or offline.
      imagePath={detail.image_preview_path || detail.image_path || detail.raw_preview_path}
      onJumpToLocation={onJumpToLocation}
      onLocationChanged={onLocationChanged}
      onSetLocation={onSetLocation}
      setByHand={partial || detail.location?.source === "manual"}
      onAnnotated={onAnnotated}
      pushToast={pushToast}
    />
  );

  const sourceSection = api.can("fileSystem") ? (
    <Section title={t("sections.source")}>
      {onOpenFolder && detail.image_path ? (
        <DetailRow label={t("rows.folder")}>
          <button
            type="button"
            className="max-w-full cursor-pointer truncate text-right text-accent underline decoration-accent/30 underline-offset-2 transition-colors hover:text-accent hover:decoration-accent/60"
            onClick={() => onOpenFolder(parentDir(detail.image_path))}
            title={parentDir(detail.image_path)}
            data-testid="inspector-folder"
          >
            {folderName(parentDir(detail.image_path))}
          </button>
        </DetailRow>
      ) : null}
      <DetailRow label={t("rows.asset")}>
        {missing ? (
          <span className="flex min-w-0 items-center justify-end gap-1.5">
            <span className="shrink-0 select-none rounded border border-[rgba(239,159,39,0.42)] px-1 text-[10px] text-[#EF9F27]">{t("missing.badge")}</span>
            <span className="truncate text-muted2 line-through" data-testid="inspector-source-path" data-path={detail.image_path} data-missing="true">{escapePathLabel(detail.image_path)}</span>
          </span>
        ) : (
          <button
            type="button"
            className="max-w-full cursor-pointer break-all text-right text-accent underline decoration-accent/30 underline-offset-2 transition-colors hover:text-accent hover:decoration-accent/60"
            onClick={() => void api.revealPath(detail.image_path)}
            title={t("reveal")}
            data-testid="inspector-source-path"
            data-path={detail.image_path}
            data-missing="false"
          >
            {escapePathLabel(detail.image_path)}
          </button>
        )}
      </DetailRow>
      {detail.pair_raw_path ? (
        <DetailRow label={t("rows.rawFile")}>
          <button
            type="button"
            className="max-w-full cursor-pointer break-all text-right text-accent underline decoration-accent/30 underline-offset-2 transition-colors hover:text-accent hover:decoration-accent/60"
            onClick={() => void api.revealPath(detail.pair_raw_path)}
            title={t("reveal")}
            data-testid="inspector-raw-pair"
          >
            {escapePathLabel(detail.pair_raw_path)}
          </button>
        </DetailRow>
      ) : null}
      {isAudio || (detail.pair_raw_path && !detail.raw_path) ? null : (
      <DetailRow label={t("rows.rawSource")}>
        {detail.raw_path ? (
          <span className="inline-flex max-w-full items-start justify-end gap-1.5">
            <button
              type="button"
              className="max-w-full cursor-pointer break-all text-right text-accent underline decoration-accent/30 underline-offset-2 transition-colors hover:text-accent hover:decoration-accent/60"
              onClick={() => void api.revealPath(detail.raw_path)}
              title={t("reveal")}
              data-testid="inspector-raw-source"
            >
              {escapePathLabel(detail.raw_path)}
            </button>
            {detail.raw_in_library && detail.raw_asset_id ? (
              <button
                type="button"
                className="mt-px shrink-0 rounded-full p-0.5 text-muted2 transition-colors hover:bg-hover hover:text-text"
                onClick={() => onSelectAsset?.(detail.raw_asset_id)}
                title={t("rows.showRaw")}
                aria-label={t("rows.showRaw")}
                data-testid="inspector-show-raw"
              >
                <Images className="h-3 w-3" />
              </button>
            ) : null}
            {/* One to confirm has Not This One instead. */}
            {rawLinks && detail.raw_linked && detail.match_status !== "pending_confirmation" ? (
              <button
                type="button"
                className="mt-px shrink-0 rounded-full p-0.5 text-muted2 transition-colors hover:bg-hover hover:text-text"
                onClick={() => void rawLinks.unlink([detail.asset_id])}
                title={t("rawSource.unlink")}
                aria-label={t("rawSource.unlink")}
                data-testid="inspector-unlink-raw"
              >
                <Unlink className="h-3 w-3" />
              </button>
            ) : null}
          </span>
        ) : (
          <span className="inline-flex max-w-full items-start justify-end gap-1.5">
            {isIndexed ? null : t("notLinked")}
            {rawLinks && detail.raw_ruled_out ? (
              <button
                type="button"
                className="mt-px shrink-0 rounded-full p-0.5 text-muted2 transition-colors hover:bg-hover hover:text-text"
                onClick={() => void rawLinks.rematch([detail.asset_id])}
                title={t("rawSource.rematch")}
                aria-label={t("rawSource.rematch")}
                data-testid="inspector-rematch-raw"
              >
                <RefreshCw className="h-3 w-3" />
              </button>
            ) : null}
          </span>
        )}
      </DetailRow>
      )}
      {detail.raw_path && detail.match_status === "pending_confirmation" ? (
        <div className="flex flex-wrap items-center justify-end gap-1.5 pb-[3px]" data-testid="inspector-raw-source-pending">
          <span className="mr-auto shrink-0 rounded bg-[rgba(239,159,39,0.14)] px-1.5 py-px text-[10.5px] text-[#EF9F27]">{t("rawSource.pending")}</span>
          <span className="flex shrink-0 gap-1.5">
            <Button
              disabled={decidingSource}
              onClick={() => void decideRawSource(false)}
              size="xs"
              data-testid="inspector-raw-source-reject"
            >
              {t("rawSource.reject")}
            </Button>
            <Button
              disabled={decidingSource}
              onClick={() => void decideRawSource(true)}
              variant="primary"
              size="xs"
              data-testid="inspector-raw-source-confirm"
            >
              {t("rawSource.confirm")}
            </Button>
          </span>
        </div>
      ) : null}
      {imageMeta.software ? <DetailRow label={t("rows.lastEditedBy")}>{imageMeta.software}</DetailRow> : null}
    </Section>
  ) : null;

  const cameraSection = !isVideo && !isAudio ? (
    <Section title={t("sections.camera")}>
      <DetailRow label={t("rows.camera")}>{rawMeta.camera_model || imageMeta.camera_model || none}</DetailRow>
      <DetailRow label={t("rows.lens")}>{rawMeta.lens_model || imageMeta.lens_model || none}</DetailRow>
    </Section>
  ) : null;

  const exposureSection = hasExposure ? (
    <Section title={t("sections.exposure")}>
      {focal ? <DetailRow label={t("rows.focalLength")}>{focal}</DetailRow> : null}
      {aperture ? <DetailRow label={t("rows.aperture")}>{aperture}</DetailRow> : null}
      {shutter ? <DetailRow label={t("rows.shutter")}>{shutter}</DetailRow> : null}
      {iso ? <DetailRow label={t("rows.iso")}>{iso}</DetailRow> : null}
    </Section>
  ) : null;

  const datesSection = (
    <Section title={t("sections.dates")}>
      <DetailRow label={t("rows.imported")}><span data-testid="inspector-imported">{formatTimestamp(detail.imported_at || imageMeta.imported_at, { zoneless: "utc" })}</span></DetailRow>
      {!isAudio && <DetailRow label={t("rows.captured")}><span data-testid="inspector-captured">{formatTimestamp(rawMeta.capture_time || imageMeta.capture_time)}</span></DetailRow>}
      <DetailRow label={t("rows.modified")}><span data-testid="inspector-modified">{formatTimestamp(imageMeta.modified_time || detail.modified_time || detail.updated_at, { zoneless: "utc" })}</span></DetailRow>
    </Section>
  );

  // Where the photo is: put there by hand, or by its camera's GPS. An AI's guess
  // is in the analysis' own section, with the actions that go with it.
  // A row has the camera's GPS, and doesn't say whether the user has put the photo elsewhere.
  const source = partial ? null : detail.location ? detail.location.source : gps ? "exif" : null;
  const hasPlaceToCome = partial && gps;
  const placed = source === "manual" ? placeLabel(detail.location.place, i18n.language) : null;
  const canSetLocation = onSetLocation && !isAudio;
  const jump = (label, title) => (
    <button
      type="button"
      onClick={() => onJumpToLocation?.(detail.asset_id)}
      title={title}
      className="cursor-pointer text-right text-accent underline decoration-accent/30 underline-offset-2 transition-colors hover:decoration-accent/60"
      data-testid="inspector-location"
    >
      {label}
    </button>
  );
  const locationAction = (Icon, label, testId, onClick) => (
    <button
      type="button"
      className="shrink-0 rounded-full p-0.5 text-muted2 transition-colors hover:bg-hover hover:text-text"
      title={label}
      aria-label={label}
      onClick={onClick}
      data-testid={testId}
    >
      <Icon className="h-3 w-3" />
    </button>
  );
  const locationSection = source === "ai" || (!source && !canSetLocation && !hasPlaceToCome) ? null : (
    <Section title={t("sections.location")}>
      {source ? (
        <>
          {placed
            ? <DetailRow label={t("rows.place")}>{jump([placed.name, ...placed.context].join(" · "), `${coordinatesLabel(detail.location)}\n${t("rows.placeJump")}`)}</DetailRow>
            : <DetailRow label={t("rows.gps")}>{jump(gps, t("rows.gpsJump"))}</DetailRow>}
          <DetailRow label={t("rows.locationSource")}>
            <span className="inline-flex items-center justify-end gap-1" data-testid="inspector-location-source" data-source={source}>
              {t(`locationSource.${source}`)}
              {canSetLocation ? locationAction(Pencil, t("setLocation"), "inspector-set-location", () => onSetLocation([detail.asset_id])) : null}
              {placed && onClearLocation ? locationAction(MapPinOff, t("clearLocation"), "inspector-clear-location", () => onClearLocation([detail.asset_id])) : null}
            </span>
          </DetailRow>
        </>
      ) : hasPlaceToCome ? (
        <>
          <DetailRow label={t("rows.gps")} />
          <DetailRow label={t("rows.locationSource")} />
        </>
      ) : (
        <DetailRow label={t("rows.place")}>
          {partial ? null : (
            <button
              type="button"
              onClick={() => onSetLocation([detail.asset_id])}
              className="cursor-pointer text-right text-muted2 transition-colors hover:text-text"
              data-testid="inspector-set-location"
            >
              {t("setLocation")}
            </button>
          )}
        </DetailRow>
      )}
    </Section>
  );

  return (
    <aside
      className={`flex h-full flex-col overflow-hidden border-l ${lightbox ? "border-transparent" : "border-border/40 bg-chrome"}`}
      data-inspector-variant={variant}
      aria-busy={partial || undefined}
      onClickCapture={ignoreSelectionClick}
    >
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {lightbox ? null : (
          <>
            <div className={`relative mb-4 flex h-[200px] items-center justify-center overflow-hidden ${isAudio ? "group mx-auto aspect-square max-w-full rounded-md" : ""}`}>
              {isAudio ? (
                <>
                  <AudioArtwork item={detail} className="h-full w-full overflow-hidden rounded-md" />
                  {onAudition ? <AuditionButton item={detail} onAudition={() => onAudition(detail.asset_id)} /> : null}
                </>
              ) : previewPath ? (
                <div className="relative max-h-full max-w-full">
                  <img src={localFileUrl(previewPath)} alt={detail.stem} className="max-h-[200px] max-w-full object-contain" draggable={false} />
                  {/* The img box hugs the rendered image (auto size + max constraints),
                      so normalized face boxes map straight to percentages. */}
                  {(detail.people?.faces || []).map((face) => {
                    const box = face.bounding_box;
                    if (!Array.isArray(box) || box.length !== 4 || face.face_id !== hoveredFaceId) return null;
                    return (
                      <div
                        key={face.face_id}
                        className="pointer-events-none absolute rounded-[3px] border-[1.5px] border-accent shadow-[0_0_0_1px_rgba(0,0,0,0.55)]"
                        style={{
                          left: `${box[0] * 100}%`,
                          top: `${box[1] * 100}%`,
                          width: `${box[2] * 100}%`,
                          height: `${box[3] * 100}%`,
                        }}
                      />
                    );
                  })}
                </div>
              ) : (
                <div className="flex items-center justify-center text-[12px] text-muted">{t("noPreview")}</div>
              )}
              <span className="absolute left-2 top-2 rounded-full bg-black/45 px-1.5 py-0.5 text-[10px] font-medium text-white">
                {formatValue}
              </span>
            </div>
            {partial ? <div className="mb-4 h-8" /> : <PaletteStrip colors={detail.colors} onPick={onColorFilter} />}
          </>
        )}

        <div className="px-0.5">
          <h2 className="select-text break-words text-[13px] font-medium leading-tight text-text" data-testid="inspector-asset-title">{imageName || detail.stem}</h2>

          {missing ? (
            <div data-testid="inspector-missing" data-source-state={detail.source_offline ? "offline" : "missing"} className="mt-2.5 flex items-start gap-2 rounded-lg border border-[rgba(239,159,39,0.42)] bg-[rgba(120,70,8,0.18)] px-2.5 py-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#EF9F27]" />
              <div className="min-w-0">
                {/* A drive or share that isn't connected: the file is likely
                    still there, so not "moved or deleted" (#518). */}
                <div className="text-[12px] leading-tight text-[#FAC775]">{t(detail.source_offline ? "missing.offlineBanner" : "missing.banner")}</div>
                <div className="mt-0.5 text-[11px] leading-tight text-[#9a8f7a]">
                  {t(detail.source_offline ? "missing.offlineHint" : "missing.hint")}
                </div>
                <button
                  type="button"
                  disabled={relinking}
                  onClick={() => void handleRelink(detail.asset_id)}
                  className="mt-2 inline-flex h-6 items-center gap-1 rounded-full bg-[#EF9F27] px-2.5 text-[11px] font-medium text-[#412402] transition-opacity hover:opacity-90 disabled:opacity-60"
                >
                  <Link2 className="h-3 w-3" />
                  {relinking ? t("missing.relinking") : t("missing.relink")}
                </button>
              </div>
            </div>
          ) : null}

          {editedFrom?.assetId === detail.asset_id ? (
            <div ref={editedFromRef} className="flow-root">
              <EditedFrom
                key={detail.asset_id}
                source={detail.edit_source}
                state={editedFrom}
                relinking={relinking}
                onSelect={onSelectAsset}
                onEdit={(options) => onEdit(detail, options)}
                onRelink={handleRelink}
              />
            </div>
          ) : partial ? <div style={{ height: editedFromHeight.current }} /> : null}

          {lightbox ? (
            <>
              {propertiesSection}
              {cameraSection}
              {exposureSection}
              {datesSection}
              {locationSection}
              {descriptionSection}
              {tagsSection}
            </>
          ) : (
            <>
              {detail.collage_sources?.length > 0 ? (
                <div className="mt-2">
                  <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted2">{t("sections.sourceImages")}</div>
                  <ThumbnailStrip items={detail.collage_sources} onSelect={onSelectAsset} testId="collage-source" />
                </div>
              ) : null}

              {detail.version_siblings?.length > 0 ? (
                <div className="mt-2">
                  <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted2">{t("sections.otherVersions")}</div>
                  <ThumbnailStrip items={detail.version_siblings} onSelect={onSelectAsset} testId="version-sibling" />
                </div>
              ) : null}

              {!isAudio && !partial && <SimilarStrip assetId={detail.asset_id} onSelect={onSelectAsset} />}

              {peopleSection}
              {propertiesSection}
              {descriptionSection}
              {tagsSection}
              {detail.asset_type === "image" && !partial && (onReadText || detail.local_ocr) && (
                <LocalTextSection detail={detail} onRead={onReadText} onClear={onRemoveText} busy={readingText} pushToast={pushToast} />
              )}
              {!isAudio && annotationsSection}
              {sourceSection}
              {cameraSection}
              {exposureSection}
              {datesSection}
              {locationSection}
            </>
          )}

        </div>
      </div>

      {faceMenu && (
        <FaceMenu
          position={faceMenu}
          onClose={() => setFaceMenu(null)}
          items={[
            ...(faceMenu.face.name?.trim() ? [{
              key: "view",
              icon: Images,
              label: t("people.openPerson", { name: faceMenu.face.name }),
              onClick: () => onOpenPersonGroup?.({ group_id: faceMenu.face.group_id, name: faceMenu.face.name }),
            }] : []),
            {
              key: "reassign",
              icon: UserRoundPen,
              label: t("people.reassign"),
              onClick: () => setPickingFace({ face: faceMenu.face, anchorRect: faceMenu.anchorRect }),
            },
            {
              key: "remove",
              icon: UserRoundX,
              label: faceMenu.face.name?.trim()
                ? t("people.removeFrom", { name: faceMenu.face.name })
                : t("people.removeFromGroup"),
              onClick: () => void applyPeopleChange(async () => {
                await api.removeFaceFromPerson({ faceId: faceMenu.face.face_id });
                pushToast?.({ title: t("people.removed"), ttl: 3500 });
              }, t("people.correctionFailed")).catch(() => {}),
            },
          ]}
        />
      )}

      {pickingFace && (
        <PersonPickerPopover
          anchorRect={pickingFace.anchorRect}
          excludeGroupId={pickingFace.face.group_id}
          subject={pickingFace.face.subject || "person"}
          onClose={() => setPickingFace(null)}
          onPick={(target) => void applyPeopleChange(async () => {
            await api.assignFaceToPerson({ faceId: pickingFace.face.face_id, groupId: target.group_id });
            pushToast?.({ title: t("people.reassigned", { name: target.name }), ttl: 3500 });
          }, t("people.correctionFailed")).catch(() => {})}
        />
      )}

      {namingFace && (
        <NamePersonPopover
          anchorRect={namingFace.anchorRect}
          group={{ group_id: namingFace.face.group_id, name: namingFace.face.name, subject: namingFace.face.subject }}
          namedGroups={namingFace.namedGroups}
          onClose={() => setNamingFace(null)}
          onRename={(name) => applyPeopleChange(
            () => api.renamePeopleGroup({ groupId: namingFace.face.group_id, name }),
            t("people.renameFailed"),
          )}
          onMerge={(target) => applyPeopleChange(
            () => api.mergePeopleGroups({ sourceGroupId: namingFace.face.group_id, targetGroupId: target.group_id }),
            t("people.mergeFailed"),
          )}
        />
      )}
    </aside>
  );
}
