// The frame's templates: a thumbnail of each on this photo, this camera's logos,
// and the user's own templates saved, renamed and deleted. A template is put on as an
// instance of it in the edit's document (EditorOverlay, doc/frameCommands.js). What
// they are made with (the EXIF, the profile, the logo registry …) is read by
// useFrameResources.

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import api from "../../../api";
import { testHooks } from "../../../testHooks";
import { FRAME_TEMPLATES } from "../frameTemplates";
import { builtInBrandMarks, builtInModelMarks, cameraNamesFor, modelKeyFor, normalizeMake } from "../render/frameLogos";
import { labelledExif, prepareLogoNeed, setBrandLogo } from "../render/brandLogos";
import { collectLogoNeeds } from "../render/frameRender";
import { USER_TEMPLATE_PREFIX, logoElementOf, resolveSource } from "../frameUserTemplates";
import { inMemoryCopy } from "../render/inMemoryCopy";
import { releaseCanvasImage } from "../render/canvasHelpers";
import { EditedPicture, lutVersionOf, onLutsReplaced } from "../render/editedPicture";
import { createStickerPictures } from "../render/stickerPictures";
import { thumbPhoto } from "../render/thumbPhoto";
import { mockupMatchFor } from "../mockups";
import { createFrameResources } from "../doc/frameResources";
import { leavesOn } from "../doc/nodeTree";
import { lutsOfPictures } from "../doc/pictureEdits";
import { thumbnailKey } from "../doc/thumbnailDoc";
import { userTemplateFromArtboard } from "../doc/userTemplate";
import { stableHash } from "../../../../shared/editGeometry.mjs";
import { picturesToKeep } from "../../../../shared/editRecipe.mjs";
import { frameLoaders } from "./frameLoaders";
import { drawThumbnails } from "./frameThumbnails";
import { cameraLabel, ensureFrameFontsLoaded } from "./useFrameResources";

// The sticker library, for a document with pictures from files that are no logo: of those a
// template has only the library's.
async function stickersFor(doc) {
  const hasPictures = picturesToKeep(doc).some(({ ref }) => ["asset", "library", "file"].includes(ref.kind));
  return hasPictures && api.has("stickerList") ? api.stickerList() : [];
}

// `plain` is the content as it is seen (usePlainLayer): what a thumbnail frames.
// `resources` is useFrameResources's. `doc`: the edit's document, whose all a thumbnail
// shows (but for the template on it); `blobs`, `stickerImageCache`: its pixels and its
// stickers' pictures (useStickerImageCache); `depth`: the photo's depth field, or null.
export function useFrameTool({
  active, transformedPreview, plain, resources, doc = null, blobs = null, stickerImageCache = null, depth = null,
}) {
  const { key: plainKey, ready: plainReady, draw: drawPlain } = plain;
  const { exif, exifKey, profile, userTemplates, logos, loadLogos, frame } = resources;

  const [thumbs, setThumbs] = useState(new Map()); // templateId -> dataURL
  const logoCacheRef = useRef(new Map());
  const thumbsKeyRef = useRef(null);
  // A set of thumbnails made is counted once React has put it in the panel (a test's
  // getFrameThumbsMade).
  useEffect(() => {
    if (thumbs.size) testHooks()?.frameThumbsMade();
  }, [thumbs]);
  // What the thumbnails are drawn with, kept from one set to the next: the pictures by
  // their src (a user template's stickers are laid out with those they are drawn from), and
  // what is loaded for these logos (logos, fonts, cameras, stickers). The stickers for as
  // long as the photo is open (`frame` is another for the next): a subject cut out of it can
  // be tens of megabytes.
  const [pictures] = useState(createStickerPictures);
  const picturesOfRef = useRef(null);
  const thumbResourcesRef = useRef(null);
  const blobsRef = useRef(blobs);
  blobsRef.current = blobs;
  function thumbResources() {
    if (thumbResourcesRef.current?.logos !== logos) {
      const load = frameLoaders({ logos: async () => logos, blobs: () => blobsRef.current, pictures });
      thumbResourcesRef.current = { logos, resources: createFrameResources({ load }) };
    }
    return thumbResourcesRef.current.resources;
  }

  const brandLabel = (lg, level) => cameraLabel(exif, lg, level);

  // ── This photo's camera logos ───────────────────────────────────────────
  // The camera's brand and model (as the app names them), the built-in marks
  // of each, and which of my logos the brand and the model were given: the
  // artboard's camera logo rows.
  const cameraLogo = useMemo(() => {
    if (!logos) return null;
    const names = cameraNamesFor(exif, logos.base, logos.namer);
    if (!names) return null;
    const builtIn = logos.base.byId.get(names.brandKey) || null;
    const brand = logos.registry.byId.get(names.brandKey);
    const model = String(exif.camera_model || "").trim();
    const toMarks = (variants) => variants.flatMap((variant) => {
      const svg = logos.svgs[variant.file];
      // One colour is tinted by frames, unlike Leica's red dot or a two-colour lockup.
      return svg ? [{
        id: variant.id,
        src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
        tintable: !variant.colorLocked && !variant.tintableColors?.length,
      }] : [];
    });
    return {
      ...names, model,
      // Mine, for the whole brand / for this model (its own or one named the
      // same: a drone's other lens). A deleted logo is no choice.
      brandChoice: brand?.mine?.personal || null,
      modelChoice: (model && brand?.mineModels?.find((v) => v.model === normalizeMake(model))?.personal) || null,
      brandMarks: toMarks(builtInBrandMarks(builtIn)),
      modelMarks: toMarks(builtInModelMarks(builtIn, model)),
    };
  }, [logos, exifKey]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The image a brand logoRef shows on this photo now (its mark, or the logo
   *  chosen for the brand); `instead` when the camera has none, or it cannot be had: null
   *  for a mark of the camera's that is there but can't be read or drawn. */
  async function brandLogoFor(ref, instead = null) {
    const lg = await loadLogos();
    const need = collectLogoNeeds({ elements: [logoElementOf(ref)] }, exif, lg.registry, { outH: 1600 })[0];
    if (!need) return instead;
    if (!logoCacheRef.current.has(need.key)) {
      const img = await prepareLogoNeed(need, lg.svgs).catch(() => null);
      if (img) logoCacheRef.current.set(need.key, img);
    }
    return logoCacheRef.current.get(need.key) || (need.personal || !lg.svgs[need.file] ? instead : null);
  }

  /** Which of the camera's logos a brand logoRef is drawn as on this photo: a mark's id, or one of
   *  my logos' (`mine`); null when the camera has none, or they are not read yet. */
  function cameraMarkOf(ref) {
    const need = logos && collectLogoNeeds({ elements: [logoElementOf(ref)] }, exif, logos.registry, { outH: 1600 })[0];
    return need ? { id: need.personal ? null : need.variant.id, mine: need.personal, variant: need.variant } : null;
  }

  /** The layer-list name of this camera's logo as it stands now (`level`
   *  "brand": of the brand's, whatever the model has). */
  async function cameraLogoLabel(level) {
    return brandLabel(await loadLogos(), level);
  }

  /** Give this camera's brand ("brand") or its model ("model") one of my
   *  logos, or (null) take that choice back; resolves once the registry has
   *  been read again. Models named the same are one camera with one choice,
   *  kept on this model (the registry lends it to the others). */
  async function setCameraLogo(logoId, scope = "brand") {
    if (!cameraLogo) return;
    if (scope !== "model") await setBrandLogo(cameraLogo.brandKey, logoId);
    else if (cameraLogo.modelKey) {
      const { brandKey, model, modelKey } = cameraLogo;
      const chosen = logos?.brandLogos || {};
      for (const other of logos?.namer.sameCamera(brandKey, model) || []) {
        const key = modelKeyFor(brandKey, other);
        if (key !== modelKey && chosen[key]) await setBrandLogo(key, null);
      }
      await setBrandLogo(modelKey, logoId);
    }
    await loadLogos();
  }

  // What a set of thumbnails is of, besides the photo as it is seen (plainKey): the edit
  // but for the template on it (thumbnailKey), the EXIF, the profile and the user's
  // templates, by what they are; the logos by which read of them it is; and which version of its
  // file each LUT of the pictures added to it is.
  const docKey = useMemo(() => (doc ? thumbnailKey(doc) : null), [doc]);
  const pictureLuts = useMemo(() => (doc ? lutsOfPictures(doc) : []), [doc]);
  const lutsKey = useSyncExternalStore(onLutsReplaced, useCallback(() => pictureLuts.map((id) => `${id}:${lutVersionOf(id)}`).join("|"), [pictureLuts]));
  const dataKey = useMemo(() => stableHash({ profile, userTemplates }), [profile, userTemplates]);
  const thumbsKey = `${plainKey}|${exifKey}|${docKey}|${dataKey}|${lutsKey}`;
  // The depth, by which field it is, where something on the photo is behind the subject:
  // without one, another field draws them the same.
  const behind = useMemo(() => !!doc && leavesOn(doc, "photo").some(({ occlusion }) => occlusion && occlusion.z < 1), [doc]);
  const thumbsDepth = behind ? depth : null;

  // Small framed previews of every template, each what clicking it puts on, so the panel
  // shows what each looks like instead of a bare name list. Made again only for another
  // key: shown again with the same photo, edit and EXIF, they are the ones there are.
  // Not while the LUT chosen is being graded: they'd be of the photo without it, and made
  // again in a moment.
  useEffect(() => {
    if (!active || !plainReady || !logos || !doc) return;
    const prev = thumbsKeyRef.current;
    if (prev && prev.key === thumbsKey && prev.logos === logos && prev.depth === thumbsDepth) return;
    let alive = true;
    // Debounce: an undo or redo, or the LUT, can change the photo again at once;
    // without this a cut + every template drawn + JPEG encode ran on each change.
    // Coalesce to the last settled one (review F9).
    const timer = setTimeout(() => {
    // How long a set of them takes, start to shown (scripts/bench-editor's reentry).
    performance.mark("frame-thumbs:start");
    (async () => {
      await ensureFrameFontsLoaded(); // measure against Outfit, not a fallback
      if (!alive) return;
      const content = drawPlain();
      if (!content) return;
      const scaled = thumbPhoto(content);
      releaseCanvasImage(content);
      // Every thumbnail is read back, and one drawn on the GPU waits for it
      // here, on the main thread, each time: on a slow GPU (the macOS CI
      // machine's) for up to a minute, in which nothing else ran, a save
      // included. So they are drawn in memory, from a small photo that is
      // itself read from the GPU in a worker, and between two templates
      // whatever is waiting gets to run.
      const small = await inMemoryCopy(scaled, "frame-thumbs");
      if (!alive) return;
      const loaded = thumbResources();
      if (picturesOfRef.current !== frame) {
        picturesOfRef.current = frame;
        pictures.clear();
        loaded.forget("stickers");
      }
      // One that is edited is another with every change of that, and has pixels of its own.
      for (const [src, image] of pictures) if (image instanceof EditedPicture && !stickerImageCache?.has(src)) pictures.delete(src);
      for (const [src, image] of stickerImageCache ?? []) pictures.set(src, image);
      const made = await drawThumbnails({
        doc, small, photoKey: plainKey, templates: [...FRAME_TEMPLATES, ...userTemplates],
        exif, profile, logos, blobs, resources: loaded, pictures, depth: thumbsDepth, isAlive: () => alive,
      });
      if (!made || !alive) return;
      thumbsKeyRef.current = { key: thumbsKey, logos, depth: thumbsDepth };
      setThumbs(made.thumbs);
      performance.mark("frame-thumbs:done");
    })();
    }, 200);
    return () => { alive = false; clearTimeout(timer); };
  }, [active, plainReady, thumbsKey, logos, thumbsDepth]); // eslint-disable-line react-hooks/exhaustive-deps

  // The photo's camera has no mockup picture (a phone, a maker not here, no
  // EXIF): the camera's section says so. { camera: its name or null } or null.
  const mockupMissing = useMemo(() => {
    const labelled = labelledExif(exif, logos);
    if (mockupMatchFor(labelled) !== "none") return null;
    return { camera: labelled.camera_label || labelled.camera_model || null };
  }, [exifKey, logos]); // eslint-disable-line react-hooks/exhaustive-deps

  // The user's own templates first, then the built-ins.
  const templates = useMemo(() => [...userTemplates, ...FRAME_TEMPLATES], [userTemplates]);

  const { changeTemplates } = resources;
  // What is on the artboard as it is seen, as a new template (doc/userTemplate.js): the
  // edit's document and its layout with the colours the app gives (useEditDocument's),
  // and what the layout measures text with (useLayoutEnv's). Returns how many layers
  // could not be kept, and how many stay with the photo they are on.
  async function saveTemplate(name, { doc, layout, measure }) {
    if (!transformedPreview) return null;
    const id = `${USER_TEMPLATE_PREFIX}${crypto.randomUUID()}`;
    const stickers = await stickersFor(doc);
    const { template, ...left } = userTemplateFromArtboard(doc, layout, { id, name, measure, exif: labelledExif(exif, logos), stickers });
    await changeTemplates((list) => [template, ...list]);
    return { template, ...left };
  }
  // The id never changes: an agent holding it keeps working after a rename.
  const renameTemplate = (id, name) => changeTemplates((list) => list.map((t) => (t.id === id ? { ...t, name } : t)));
  const duplicateTemplate = (id, name) => {
    const source = userTemplates.find((t) => t.id === id);
    if (!source) return null;
    const copy = { ...JSON.parse(JSON.stringify(source)), id: `${USER_TEMPLATE_PREFIX}${crypto.randomUUID()}`, name };
    return changeTemplates((list) => {
      const at = list.findIndex((t) => t.id === id) + 1;
      return [...list.slice(0, at), copy, ...list.slice(at)];
    });
  };
  const deleteTemplate = (id) => changeTemplates((list) => list.filter((t) => t.id !== id));

  return {
    templates,
    thumbs,
    saveTemplate, renameTemplate, duplicateTemplate, deleteTemplate,
    // A token source ({camera_model}, an EXIF row, {author}) for this photo.
    resolveSource: (source) => resolveSource(source, labelledExif(exif, logos), profile),
    logosReady: !!logos,
    cameraLogo, brandLogoFor, cameraMarkOf, cameraLogoLabel, setCameraLogo,
    mockupMissing,
    // Which of my logos cameras use ({ brand or brand#model: logo id }).
    brandLogos: logos?.brandLogos || null,
  };
}
