import api from "../../../src/api";
import { useEffect, useEffectEvent, useMemo, useReducer, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlignJustify,
  ChevronDown,
  ImagePlus,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  StretchHorizontal,
  Trash2,
  X,
} from "lucide-react";

import { has4K, ProviderModal } from "./providers";
import {
  activateProvider, modelsFor, removeProvider, saveProvider, selectModel, useRepaintPanelProviders,
} from "./preferences";
import RepaintVersions from "./RepaintVersions";
import { useRepaintJob } from "./useRepaintJob";
import { versionRows } from "./versionRows";
import AspectChoice from "../../../src/components/AspectChoice";
import { Button, Checkbox, Modal, Select, SliderRow, TextArea, TextInput } from "../../../src/ui";
import cx from "../../../src/ui/cx";
import { fileName, localFileUrl } from "../../../src/utils/format";
import { usePref } from "../../../src/hooks/usePref";
import { bool, numberIn, oneOf, text } from "../../../src/utils/prefs";

// Style references: photos whose colours and mood the repaint should take
// on. With references and no prompt of the user's own, this is what is sent
// (the sidecar adds the sentence that says which image is which); the style
// presets are set aside, since a reference is the look. More than a few
// references dilute each other and some providers cap the input images.
const MAX_REFERENCES = 4;
const REFERENCE_PROMPT =
  "Re-grade this photograph so that its colour palette, tonal contrast, white balance, saturation, film grain " +
  "and overall mood match the reference image(s). Keep it a realistic photograph and keep its composition, " +
  "subjects, geometry and details exactly as they are; change only colour and tone.";

const ASPECT_OPTIONS = [
  { value: "auto", label: "Auto" },
  { value: "1:1", label: "1:1" },
  { value: "3:4", label: "3:4" },
  { value: "4:3", label: "4:3" },
  { value: "9:16", label: "9:16" },
  { value: "16:9", label: "16:9" },
];

const RESOLUTION_OPTIONS = [
  { value: "1k", label: "1K" },
  { value: "2k", label: "2K" },
  { value: "4k", label: "4K" },
];

const STYLE_PREF = "repaint.style";

const INITIAL_STYLES = [
  { id: "classical-oil", name: "Classical Oil Painting", prompt: "Transform this photo into a classical oil painting style. Strictly preserve the original composition, perspective, subject placement, and scene layout. Do not add or remove major elements, and do not change the camera angle. Preserve the real architectural or human structure and the original lighting direction. Emphasize rigorous perspective, balanced composition, sculptural volume, restrained and sophisticated color relationships, and fine oil-paint texture. The final image should feel solemn, rational, harmonious, and classically refined. Avoid modern digital illustration aesthetics, exaggerated anime stylization, and excessive fantasy effects." },
  { id: "baroque", name: "Baroque Dramatic Lighting", prompt: "Transform this photo into a Baroque oil painting style. Strictly preserve the main subject and spatial relationships. Preserve the original scene structure while emphasizing strong chiaroscuro, spotlight-like dramatic illumination, deep shadows, rich material density, and narrative tension. The overall mood should feel solemn, intense, and theatrical, like a Baroque master painting. Avoid cartoon stylization, flat high-saturation rendering, and modern photo-editing aesthetics." },
  { id: "academic-realist", name: "Academic Realist Oil Painting", prompt: "Transform this photo into a 19th-century academic painting style. Strictly preserve realistic proportions, facial structure, and architectural form. Emphasize highly finished details, smooth and precise tonal transitions, refined material rendering, and elegant, restrained color harmony. The final image should resemble a museum-quality academic portrait or landscape painting. Avoid rough painterly treatment, comic-style linework, or concept-art shortcuts." },
  { id: "impressionist", name: "Impressionist Light and Color", prompt: "Transform this photo into an Impressionist painting style. Strictly preserve the original composition and subject layout. Keep the original lighting logic and major forms, but soften overly sharp photographic detail. Emphasize visible brushwork, luminous atmosphere, the movement of light across buildings, trees, and water, and soft yet bright broken color. The final image should feel airy, poetic, and plein-air in spirit. Avoid photographic realism, overly thick paint, and harsh black outlines." },
  { id: "post-impressionist", name: "Post-Impressionist Structural Color", prompt: "Transform this photo into a Post-Impressionist painting style. Strictly preserve the main structure and spatial depth. Emphasize simplified color masses, rhythmic brushwork, slightly subjective warm-cool relationships, and a clearer sense of structural form. The result should feel like a classic painting that balances observation and design. Avoid pure abstraction, flat anime coloring, and excessive softness." },
  { id: "impasto", name: "Expressive Impasto Oil Painting", prompt: "Transform this photo into an expressive impasto oil painting style. Preserve the main composition and scene information while emphasizing directional brushwork, thick tactile paint buildup, more dynamic skies and clouds, and emotionally intensified color. The final image should feel energetic, vivid, and full of painterly life. Do not let it become abstract or lose subject readability." },
  { id: "symbolist", name: "Symbolist Dream Atmosphere", prompt: "Transform this photo into a Symbolist painting style. Strictly preserve the original composition and subject relationships. Keep the real spatial foundation, but enhance mysterious diffused light, poetic color, slightly surreal yet still tactile materials, and a quiet dreamlike atmosphere. The final image should feel like a poetic scene suspended between reality and vision. Avoid cyberpunk elements and high-contrast commercial poster aesthetics." },
  { id: "surrealism", name: "Surrealism", prompt: "Transform this photo into a Surrealist style. Strictly preserve the original structure and major elements, and do not introduce bizarre new objects. Let the image feel real in texture but unreal in mood: calm yet uncanny light, slightly dreamlike spatial logic, and crisp detail within an unfamiliar atmosphere. The final result should feel surreal but believable. Avoid humor, collage chaos, or cheap visual effects." },
  { id: "watercolor", name: "Transparent Watercolor", prompt: "Transform this photo into a refined transparent watercolor style. Preserve the original composition and major structure. Emphasize luminous layered washes, soft bleeding edges, paper texture, airy negative space, and gentle light. The result should feel bright, breathable, elegant, and like a highly finished travel watercolor painting. Avoid thick oil-paint texture, harsh outlines, and photographic realism." },
  { id: "gouache", name: "Matte Gouache Illustration", prompt: "Transform this photo into a gouache illustration style. Preserve the original structure and perspective. Emphasize matte surfaces, soft opaque color layering, clearly simplified forms, and gentle design-oriented color blocking. The final image should feel like a high-end editorial illustration or vintage travel poster. Avoid photo texture, excessive realistic reflections, and heavy oil-paint materiality." },
  { id: "editorial-illustration", name: "Modern Editorial Illustration", prompt: "Transform this photo into a modern editorial illustration style. Preserve the subject and spatial information. Emphasize simplified geometric color planes, clean edges, a small amount of hand-drawn texture, a strong visual focal point, and sophisticated magazine-illustration sensibility. The result should feel minimal, modern, restrained, and design-forward. Avoid children's-book aesthetics, overly cartoonish rendering, or excessive texture noise." },
  { id: "chinese-ink", name: "Chinese Ink Painting", prompt: "Transform this photo into a Chinese ink landscape painting style. Preserve the original layout of mountains, architecture, water, and trees, but reduce photographic detail. Emphasize ink tonal variation, negative space, mist, expressive brush texture, and layered spatial atmosphere. The final image should feel ethereal, restrained, and deeply rooted in East Asian landscape aesthetics. Avoid Western oil-lighting treatment and highly saturated commercial illustration color." },
  { id: "blue-green-landscape", name: "Blue-Green Landscape Painting", prompt: "Transform this photo into a classical blue-green landscape painting style. Preserve the original spatial structure while emphasizing mineral-like blue, green, and ochre tones, finely rendered mountain textures, and decorative mist treatment. The final image should feel elegant, ornate, and rooted in classical Eastern decorative painting. Avoid modern photographic realism and Western fantasy aesthetics." },
  { id: "ukiyo-e", name: "Ukiyo-e / Shin-Hanga", prompt: "Transform this photo into a style blending Ukiyo-e and Shin-Hanga. Preserve the original composition and landmark information. Emphasize crisp outlines, clean flat color planes, rhythmic linework, decorative composition, and woodblock-print color sensibility. The final image should feel elegant, flattened, and classically Japanese in visual character. Avoid photographic realism and thick Western painterly rendering." },
  { id: "vintage-poster", name: "Vintage Travel Poster", prompt: "Transform this photo into a vintage travel poster style with printmaking influence. Preserve the main architecture and terrain silhouette. Emphasize graphic silhouettes, broad color fields, a limited palette, subtle paper grain, and printed-poster character. The final image should feel like a premium mid-20th-century travel poster. Avoid modern 3D-render aesthetics and overly detailed photoreal materials." },
  { id: "anime-bg", name: "High-End Anime Background Art", prompt: "Transform this photo into a high-end anime background art style. Strictly preserve the original composition, perspective, architecture, and scene layout. Do not add or remove major elements, and do not change the camera angle. Preserve the real-world structural logic of buildings and streets while emphasizing clean hand-drawn linear guidance, luminous flat-painted color, natural lighting, beautifully volumetric clouds, and polished cinematic environment painting. The final image should feel like a background from a high-budget animated film. Avoid low-quality anime filter effects, chibi stylization, and cyberpunk neon overload." },
  { id: "anime-sky", name: "Cinematic Anime Sky", prompt: "Transform this photo into a cinematic anime scene style. Strictly preserve the original content and perspective while emphasizing luminous layered skies, sculptural clouds, rim light, reflections, atmospheric perspective, and emotionally precise color relationships. The image should feel like a key background frame from an animated film. Avoid rough brushwork and childlike illustration aesthetics." },
  { id: "anime-blue-hour", name: "Blue Hour Anime Background", prompt: "Transform this photo into a blue-hour anime background style. Preserve the original time-of-day atmosphere. Emphasize cool-warm sky transitions, subtle early city lights, reflections on glass and pavement, moisture in the air, and a quiet cinematic mood. Do not turn dusk into daylight, and avoid overly sugary color grading." },
  { id: "cel-shaded", name: "Clean Cel-Shaded Anime", prompt: "Transform this photo into a high-quality cel-shaded anime illustration style. Preserve the original subject and spatial relationships. Emphasize clean contours, simplified color planes, restrained cel shading, crisp highlights, and slight paper-like texture. The final image should feel fresh, light, and modern. Avoid heavy painterly rendering, excessive realistic skin texture, and photographic optical effects." },
  { id: "jp-magazine", name: "Japanese Magazine Cover", prompt: "Transform this photo into a Japanese magazine-cover illustration style. Preserve the original composition and theme. Emphasize elegant simplification of facial or architectural forms, restrained color design, soft shadows, and subtle editorial sophistication. The final image should feel refined, stylish, and lightly retro. Avoid children's-book visuals and game character key art aesthetics." },
  { id: "magical-realism", name: "Magical Realism", prompt: "Transform this photo into a magical realism style. Preserve the real-world architectural and lighting logic, and introduce wonder only through atmosphere: richer air layers, slightly uncanny yet believable color and light, and a tactile dreamlike mood. The final image should feel surreal but grounded, magical but tactile. Avoid obvious magical effects and excessive floating fantasy elements." },
  { id: "fantasy-env", name: "European Fantasy Environment", prompt: "Transform this photo into a high-quality fantasy environment painting style. Strictly preserve the original composition and scene structure, and do not add obvious new elements. Emphasize grand spatial scale, intricate architectural layering, epic clouds, world-building richness, and cinematic environment-painting polish. The final image should feel like premium fantasy concept art. Avoid plain photorealism and cyberpunk styling." },
  { id: "aaa-concept", name: "AAA Game Concept Art", prompt: "Transform this photo into AAA game environment concept art. Preserve the original content and landmark structure. Emphasize designed light organization, a clear focal hierarchy, layered material rendering, volumetric clouds, environmental storytelling, and a polished concept-art finish. The final image should feel immersive, believable, and grand in scale. Avoid low-detail matte-painting blur." },
  { id: "art-deco", name: "Art Deco", prompt: "Transform this photo into an Art Deco style. Strictly preserve the main subject and composition. Emphasize geometric silhouettes, elegant and luxurious color orchestration, streamlined but restrained decorative linework, poster-like compositional order, and urban sophistication. The final image should feel glamorous, modern, and refined. Avoid childish hand-drawn aesthetics and rough painterly treatment." },
  { id: "art-nouveau", name: "Art Nouveau", prompt: "Transform this photo into an Art Nouveau style. Preserve the original subject structure and composition. Emphasize organic curves, ornamental patterning, elegant contours, soft vintage color palettes, and decorative pictorial rhythm. The final image should feel refined, lyrical, and rich in poster-art elegance. Avoid modern cyber elements and overly aggressive geometric fragmentation." },
];

function PanelLabel({ children }) {
  return <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted2">{children}</div>;
}

function CollapsibleSection({ label, collapsed, onToggle, className, children, trailing }) {
  return (
    <div className={cx("border-b border-border/60", className)}>
      <div className="flex w-full items-center gap-2 px-4 py-3">
        <button
          type="button"
          className="flex items-center gap-2 text-left"
          onClick={onToggle}
        >
          <ChevronDown className={cx("h-3 w-3 text-muted2 transition-transform", collapsed && "-rotate-90")} />
          <PanelLabel>{label}</PanelLabel>
        </button>
        {trailing && <div className="ml-auto">{trailing}</div>}
      </div>
      {!collapsed && <div className="px-4 pb-3">{children}</div>}
    </div>
  );
}

function StyleCard({ style, active, onSelect, onEdit, onDelete }) {
  const { t } = useTranslation("repaint");
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect();
        }
      }}
      className={cx(
        "w-full rounded-lg border px-3 py-3 text-left transition-colors",
        active
          ? "border-[rgb(var(--accent-color)/0.38)] bg-[rgb(var(--accent-color)/0.10)]"
          : "border-border/60 bg-app hover:border-border hover:bg-hover/60",
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="truncate text-[12px] font-medium text-text">{style.name}</div>
          <div className="mt-1 truncate pr-1 text-[11px] leading-5 text-muted">{style.prompt}</div>
        </div>
        <div className="ml-2 flex shrink-0 items-start gap-1">
          <button
            type="button"
            className="rounded p-1 text-muted2 transition-colors hover:bg-white/6 hover:text-text"
            onClick={(event) => {
              event.stopPropagation();
              onEdit();
            }}
            title={t("editStyle")}
          >
            <Pencil className="h-4 w-4" />
          </button>
          <button
            type="button"
            className="rounded p-1 text-muted2 transition-colors hover:bg-white/6 hover:text-text"
            onClick={(event) => {
              event.stopPropagation();
              onDelete();
            }}
            title={t("deleteStyle")}
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

function StyleRow({ style, active, onSelect, onEdit, onDelete }) {
  const { t } = useTranslation("repaint");
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect();
        }
      }}
      className={cx(
        "group flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left transition-colors",
        active
          ? "bg-selected text-text"
          : "text-muted hover:bg-hover/70 hover:text-text",
      )}
    >
      <span className="truncate text-[12px]">{style.name}</span>
      <span className="flex shrink-0 items-center gap-0.5 opacity-0 group-hover:opacity-100">
        <button
          type="button"
          className="rounded p-0.5 text-muted2 transition-colors hover:text-text"
          onClick={(event) => { event.stopPropagation(); onEdit(); }}
          title={t("editStyle")}
        >
          <Pencil className="h-3 w-3" />
        </button>
        <button
          type="button"
          className="rounded p-0.5 text-muted2 transition-colors hover:text-text"
          onClick={(event) => { event.stopPropagation(); onDelete(); }}
          title={t("deleteStyle")}
        >
          <Trash2 className="h-3 w-3" />
        </button>
      </span>
    </div>
  );
}

function EditStyleModal({ title, draft, onChange, onSave, onClose }) {
  const { t } = useTranslation("repaint");
  return (
    <Modal onClose={onClose} z="overlayTop" size="w-full max-w-[360px]">
      <div>
        <div className="px-4 py-4">
          <div className="flex items-center justify-between gap-3">
            <PanelLabel>{title}</PanelLabel>
            <Button variant="icon" size="xs" className="text-muted2" onClick={onClose}>
              <X className="h-4 w-4" />
            </Button>
          </div>
          <TextInput
            size="lg"
            value={draft.name}
            onChange={(name) => onChange({ ...draft, name })}
            placeholder={t("styleName")}
            className="mt-3 w-full"
            autoFocus
          />
          <TextArea
            value={draft.prompt}
            onChange={(prompt) => onChange({ ...draft, prompt })}
            placeholder={t("prompt")}
            className="mt-2 min-h-[96px]"
          />
        </div>
        <div className="flex items-center gap-2 border-t border-border/60 px-4 py-3">
          <Button variant="primary" onClick={onSave}>{t("saveStyle")}</Button>
          <Button variant="secondary" onClick={onClose}>{t("cancel")}</Button>
        </div>
      </div>
    </Modal>
  );
}

/**
 * @param {object} props
 *   inputPath: what is sent, a picture file of the version in use (of a RAW its
 *     render, of a photo that is being overwritten the copy as it was); null
 *     while there is none
 *   outputBasePath, originAssetId: the photo's own file and its id, whichever
 *     version is in use: the repaint is a version of it and goes beside it, and
 *     its repaints are listed
 *   versions, unreadable: what the edit has of the photo, the original first, and
 *     which of the library's could not be read (versionRows.js)
 *   onUse, compareState, onCompareChange: RepaintVersions's
 *   repaintingAssetId, onStarted, onResult, followed: useRepaintJob's
 *   folder, addToFolder, onAddToFolderChange: the folder the editor was opened
 *     from and whether its box is ticked; targetCollectionId: the one the
 *     result should join. The job adds it there, not the panel: a repaint can
 *     finish after the editor is closed
 */
export default function AiRepaintPanel({
  inputPath, outputBasePath, originAssetId, versions, unreadable, onUse, onCompareChange, compareState,
  repaintingAssetId, onStarted, onResult, followed, folder, addToFolder, onAddToFolderChange, targetCollectionId,
}) {
  const { t } = useTranslation("repaint");
  const providers = useRepaintPanelProviders();
  const prefs = providers?.prefs;
  const providerInstances = prefs?.providers || [];
  const activeInstance = providerInstances.find((p) => p.id === prefs.activeProvider) || providerInstances[0];
  const activeProviderId = activeInstance?.id;
  const availableModels = activeInstance ? modelsFor(prefs, activeInstance) : [];
  const activeModelId = prefs?.selectedModels?.[activeProviderId] || availableModels[0]?.id;
  const providerConfigured = providers?.configured[activeProviderId];
  const checkingKey = Boolean(activeInstance && providerConfigured === undefined);
  const isUpscaleModel = activeModelId === "jimeng_i2i_seed3_tilesr_cvtob";
  const [styles, setStyles] = useState(null);
  // Remembered; a style that no longer exists falls back once the list loads.
  const [selectedStyleId, setSelectedStyleId] = usePref(STYLE_PREF, null, text(200));
  const [providerModalState, setProviderModalState] = useState(null); // null | { mode: "new" } | { mode: "edit", instanceId: string }
  const [editingStyleId, setEditingStyleId] = useState(null);
  const [styleDraft, setStyleDraft] = useState({ name: "", prompt: "" });
  // The run's settings, the style and the style list's look are remembered
  // (utils/prefs.js); the prompt typed here is this photo's.
  const [temperature, setTemperature] = usePref("repaint.temperature", 1, numberIn(0, 1));
  const [aspectRatio, setAspectRatio] = usePref("repaint.aspect", "auto", oneOf(ASPECT_OPTIONS.map((o) => o.value)));
  const [resolution, setResolution] = usePref("repaint.resolution", "4k", oneOf(RESOLUTION_OPTIONS.map((o) => o.value)));
  // Of the ones the model has. The one picked is kept, for a model that has it.
  const resolutions = RESOLUTION_OPTIONS.filter(({ value }) => value !== "4k" || has4K(activeInstance?.type, activeModelId));
  const usedResolution = resolutions.some(({ value }) => value === resolution) ? resolution : resolutions.at(-1).value;
  const [customPrompt, setCustomPrompt] = useState("");
  // This photo's style references (file paths); not remembered across photos.
  const [refPaths, setRefPaths] = useState([]);
  const [compactStyles, setCompactStyles] = usePref("repaint.compactStyles", false, bool);
  const [collapsedSections, setCollapsedSections] = useState(new Set());
  const [repaints, setRepaints] = useState([]);
  const [timesListed, listAgain] = useReducer((times) => times + 1, 0);
  const job = useRepaintJob({ originAssetId, repaintingAssetId, followed, onStarted, onResult, onEnd: listAgain });
  const selectedStyle = useMemo(
    () => styles?.find((entry) => entry.id === selectedStyleId) || null,
    [styles, selectedStyleId],
  );

  const loadStyles = useEffectEvent(async () => {
    const savedStyles = await api.getAiStyles();
    if (Array.isArray(savedStyles) && savedStyles.length) {
      setStyles(savedStyles);
      setSelectedStyleId((current) => (
        current && savedStyles.some((s) => s.id === current) ? current : savedStyles[0]?.id ?? null
      ));
    } else {
      setStyles(INITIAL_STYLES);
      setSelectedStyleId(INITIAL_STYLES[0]?.id ?? null);
      persistStyles(INITIAL_STYLES);
    }
  });

  useEffect(() => {
    void loadStyles();
  }, []);

  function toggleSection(key) {
    setCollapsedSections((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }

  function chooseStyle(styleId) {
    setSelectedStyleId(styleId);
  }

  useEffect(() => {
    let live = true;
    api.listRepaintHistory(outputBasePath).then((rows) => {
      if (live) setRepaints(rows);
    }, () => { /* not known now: what is listed stays */ });
    return () => { live = false; };
  }, [outputBasePath, timesListed]);
  const rows = useMemo(() => versionRows(versions, repaints, unreadable), [versions, repaints, unreadable]);

  function persistStyles(nextStyles) {
    void api.saveAiStyles(nextStyles);
  }

  function resetDraft() {
    setEditingStyleId(null);
    setStyleDraft({ name: "", prompt: "" });
  }

  function openCreateStyle() {
    setEditingStyleId("new");
    setStyleDraft({ name: "", prompt: "" });
  }

  function openEditStyle(style) {
    setEditingStyleId(style.id);
    setStyleDraft({ name: style.name, prompt: style.prompt });
  }

  function saveStyleDraft() {
    const name = styleDraft.name.trim();
    const prompt = styleDraft.prompt.trim();
    if (!name || !prompt) return;

    if (editingStyleId && editingStyleId !== "new") {
      setStyles((current) => {
        const next = current.map((entry) => (entry.id === editingStyleId ? { ...entry, name, prompt } : entry));
        persistStyles(next);
        return next;
      });
      setSelectedStyleId(editingStyleId);
    } else {
      const nextId = `style-${Date.now()}`;
      setStyles((current) => {
        const next = [...current, { id: nextId, name, prompt }];
        persistStyles(next);
        return next;
      });
      setSelectedStyleId(nextId);
    }
    resetDraft();
  }

  function deleteStyle(styleId) {
    setStyles((current) => {
      const next = current.filter((entry) => entry.id !== styleId);
      persistStyles(next);
      setSelectedStyleId((selected) => (selected === styleId ? next[0]?.id ?? null : selected));
      return next;
    });
    if (editingStyleId === styleId) resetDraft();
  }

  async function handleSaveProvider(inst, tokenValue) {
    await saveProvider(inst, tokenValue, providerModalState.mode, true);
    setProviderModalState(null);
  }

  async function handleDeleteProvider(instanceId) {
    await removeProvider(instanceId);
    setProviderModalState(null);
  }

  // The native picker is a desktop bridge method; the web build has none.
  const canPickReferences = typeof api.pickRepaintRefs === "function";
  const hasReferences = refPaths.length > 0;

  async function pickReferences() {
    const picked = await api.pickRepaintRefs();
    if (!Array.isArray(picked) || !picked.length) return;
    setRefPaths((current) => {
      const next = [...current];
      for (const p of picked) if (p && !next.includes(p)) next.push(p);
      return next.slice(0, MAX_REFERENCES);
    });
  }

  function removeReference(refPath) {
    setRefPaths((current) => current.filter((p) => p !== refPath));
  }

  function queueApply() {
    // A typed prompt always wins; otherwise references ask for their look,
    // and without them the chosen style preset is the prompt.
    const effectivePrompt = customPrompt.trim() || (hasReferences ? REFERENCE_PROMPT : selectedStyle?.prompt);
    if (!isUpscaleModel && !effectivePrompt) return;
    if (!providerConfigured) {
      if (providerInstances.length === 0) {
        setProviderModalState({ mode: "new" });
      } else {
        setProviderModalState({ mode: "edit", instanceId: activeProviderId });
      }
      return;
    }
    void job.start({
      provider: activeProviderId,
      providerType: activeInstance.type,
      sourcePath: inputPath,
      outputBasePath,
      prompt: isUpscaleModel ? "" : effectivePrompt,
      aspectRatio: aspectRatio === "auto" ? null : aspectRatio,
      resolution: usedResolution,
      temperature,
      model: activeModelId || null,
      collectionId: targetCollectionId || null,
      referencePaths: isUpscaleModel ? [] : refPaths,
    });
  }

  // A repaint of this photo, whoever started it: one more is not begun.
  const generating = job.starting || job.whose === "here" || job.whose === "photo";
  // A RAW is open for a while before there is a picture of it to send.
  const cantGenerate = generating || checkingKey || !inputPath;
  const runningElsewhere = job.whose === "photo" ? t("photoRepainting") : job.whose === "other" ? t("otherRepainting") : null;

  if (!prefs) return null;

  const editingInstance = providerModalState?.mode === "edit"
    ? providerInstances.find((p) => p.id === providerModalState.instanceId) || null
    : null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* What came of it, in sight wherever the settings are scrolled to. */}
      {generating || rows.some((row) => row.via) ? (
        <div className="shrink-0 border-b border-border/60 px-4 pb-2 pt-1">
          <RepaintVersions rows={rows} isMaking={generating} onUse={onUse} compareState={compareState} onCompareChange={onCompareChange} />
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto py-2">
        <CollapsibleSection label={t("provider")} collapsed={collapsedSections.has("provider")} onToggle={() => toggleSection("provider")}>
          <div className="flex items-center gap-2">
            <Select
              size="lg"
              value={activeProviderId || ""}
              onChange={activateProvider}
              className="min-w-0 flex-1"
              aria-label={t("provider")}
            >
              {providerInstances.length === 0 && (
                <option value="" disabled>{t("noProviders")}</option>
              )}
              {providerInstances.map((p) => (
                <option key={p.id} value={p.id}>
                  {providers.configured[p.id] === false ? t("settings:providers.withoutKey", { name: p.name }) : p.name}
                </option>
              ))}
            </Select>
            <button
              type="button"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border/70 bg-app text-text transition-colors hover:border-border hover:bg-hover"
              onClick={() => setProviderModalState({ mode: "new" })}
              title={t("addProvider")}
            >
              <Plus className="h-4 w-4" />
            </button>
            {activeProviderId && (
              <button
                type="button"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border/70 bg-app text-text transition-colors hover:border-border hover:bg-hover"
                onClick={() => setProviderModalState({ mode: "edit", instanceId: activeProviderId })}
                title={t("editProvider")}
              >
                <KeyRound className="h-4 w-4" />
              </button>
            )}
          </div>
          {activeInstance && (
            <div className="mt-2">
              <div className="text-[11px] text-muted">{t("model")}</div>
              <Select
                size="lg"
                value={activeModelId || ""}
                onChange={(id) => selectModel(activeProviderId, id)}
                className="mt-1 w-full"
                aria-label={t("model")}
              >
                {availableModels.map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </Select>
            </div>
          )}
        </CollapsibleSection>

        <CollapsibleSection label={t("parameters")} collapsed={collapsedSections.has("parameters")} onToggle={() => toggleSection("parameters")}>
          {/* Same slider-with-scrub-value control as the other panels'. */}
          <div className={cx(isUpscaleModel && "opacity-40 pointer-events-none")}>
            <SliderRow
              label={t("temperature")}
              min={0}
              max={1}
              step={0.1}
              value={temperature}
              onChange={(next) => setTemperature(Math.max(0, Math.min(1, Math.round(next * 10) / 10)))}
              compact
            />
          </div>

          <div className={cx("mt-4", isUpscaleModel && "opacity-40 pointer-events-none")}>
            <div className="text-[12px] text-text">{t("aspectRatio")}</div>
            <div className="mt-2">
              <AspectChoice
                label={t("aspectRatio")}
                options={ASPECT_OPTIONS.map(({ value: key, label }) => ({ key, label: key === "auto" ? t("editor:split.auto") : label }))}
                value={aspectRatio}
                disabled={isUpscaleModel}
                onPick={setAspectRatio}
              />
            </div>
          </div>

          <div className="mt-4">
            <div className="text-[12px] text-text">{t("resolution")}</div>
            <Select
              size="lg"
              value={usedResolution}
              onChange={setResolution}
              className="mt-2 w-full"
              aria-label={t("resolution")}
            >
              {resolutions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </div>
        </CollapsibleSection>

        <CollapsibleSection
          label={t("reference")}
          collapsed={collapsedSections.has("reference")}
          onToggle={() => toggleSection("reference")}
          className={isUpscaleModel ? "opacity-40 pointer-events-none" : undefined}
        >
          <div className="text-[11px] leading-4 text-muted">{t("referenceHint")}</div>
          {hasReferences ? (
            <div className="mt-2 flex flex-wrap gap-2" data-testid="repaint-refs">
              {refPaths.map((refPath) => (
                <div
                  key={refPath}
                  className="group relative h-14 w-20 overflow-hidden rounded-md border border-border/60 bg-app"
                  title={fileName(refPath)}
                >
                  <img src={localFileUrl(refPath)} alt="" className="h-full w-full object-cover" />
                  <button
                    type="button"
                    onClick={() => removeReference(refPath)}
                    className="absolute right-0.5 top-0.5 flex h-5 w-5 items-center justify-center rounded bg-app/80 text-muted opacity-0 transition-opacity hover:text-text group-hover:opacity-100"
                    title={t("referenceRemove")}
                    data-testid="repaint-ref-remove"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          ) : null}
          {canPickReferences && refPaths.length < MAX_REFERENCES ? (
            <button
              type="button"
              onClick={pickReferences}
              className="mt-2 flex h-8 items-center gap-1.5 rounded-md border border-dashed border-border/70 bg-app px-2.5 text-[11px] text-muted transition-colors hover:border-border hover:bg-hover hover:text-text"
              data-testid="repaint-pick-ref"
            >
              <ImagePlus className="h-4 w-4" />
              {hasReferences ? t("referenceAddMore") : t("referencePick")}
            </button>
          ) : null}
          {hasReferences ? (
            <div className="mt-2 text-[11px] leading-4 text-muted">{t("referenceActive")}</div>
          ) : null}
        </CollapsibleSection>

        <CollapsibleSection
          label={t("myStyles")}
          collapsed={collapsedSections.has("styles")}
          onToggle={() => toggleSection("styles")}
          className={isUpscaleModel ? "opacity-40 pointer-events-none" : undefined}
          trailing={
            <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                className={cx(
                  "flex h-6 w-6 items-center justify-center rounded transition-colors",
                  compactStyles ? "text-muted2 hover:bg-hover hover:text-text" : "bg-hover text-text",
                )}
                onClick={() => setCompactStyles(false)}
                title={t("expandedView")}
              >
                <StretchHorizontal className="h-3 w-3" />
              </button>
              <button
                type="button"
                className={cx(
                  "flex h-6 w-6 items-center justify-center rounded transition-colors",
                  compactStyles ? "bg-hover text-text" : "text-muted2 hover:bg-hover hover:text-text",
                )}
                onClick={() => setCompactStyles(true)}
                title={t("compactView")}
              >
                <AlignJustify className="h-3 w-3" />
              </button>
              <button
                type="button"
                className="flex h-6 w-6 items-center justify-center rounded border border-border/70 bg-app text-text transition-colors hover:border-border hover:bg-hover"
                onClick={openCreateStyle}
                title={t("newStyle")}
              >
                <Plus className="h-3 w-3" />
              </button>
            </div>
          }
        >
          <div className="mb-3">
            <div className="relative">
              <TextArea
                value={customPrompt}
                onChange={setCustomPrompt}
                placeholder={t("onetimePrompt")}
                rows={2}
                className="resize-none"
              />
              {customPrompt.trim() && (
                <button
                  type="button"
                  className="mt-1.5 inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-muted transition-colors hover:bg-hover hover:text-text"
                  onClick={() => {
                    setEditingStyleId("new");
                    setStyleDraft({ name: "", prompt: customPrompt.trim() });
                  }}
                  title={t("saveAsStyle")}
                >
                  <Plus className="h-3 w-3" />
                  {t("saveAsStyle")}
                </button>
              )}
            </div>
          </div>
          {/* With references the look comes from them, not a preset. */}
          <div className={cx("max-h-[200px] overflow-y-auto", compactStyles ? "space-y-0.5" : "space-y-2", hasReferences && "opacity-40 pointer-events-none")}>
            {!styles ? (
              <div className="flex items-center gap-2 py-4 text-[11px] text-muted2">
                <Loader2 className="h-4 w-4 animate-spin" />
                {t("loadingStyles")}
              </div>
            ) : styles.map((style) => compactStyles ? (
              <StyleRow
                key={style.id}
                style={style}
                active={selectedStyleId === style.id}
                onSelect={() => chooseStyle(style.id)}
                onEdit={() => openEditStyle(style)}
                onDelete={() => deleteStyle(style.id)}
              />
            ) : (
              <StyleCard
                key={style.id}
                style={style}
                active={selectedStyleId === style.id}
                onSelect={() => chooseStyle(style.id)}
                onEdit={() => openEditStyle(style)}
                onDelete={() => deleteStyle(style.id)}
              />
            ))}
          </div>
        </CollapsibleSection>

      </div>

      <div className="shrink-0 border-t border-border/60 px-3 py-2">
        <div className="flex items-center gap-2">
          {folder ? (
            <Checkbox
              className="flex-1"
              label={t("addToFolder", { name: folder.name })}
              checked={addToFolder}
              onChange={onAddToFolderChange}
              testId="repaint-add-to-folder"
            />
          ) : <div className="flex-1" />}
          <button
            type="button"
            className={cx(
              "inline-flex h-8 items-center justify-center rounded-md px-3 py-0 text-[12px] font-medium transition-colors",
              generating
                ? "ai-generating-btn text-accentInk"
                : providerConfigured && (isUpscaleModel || selectedStyle || customPrompt.trim() || hasReferences)
                  ? "bg-[rgb(var(--accent-color))] text-accentInk hover:brightness-110"
                  : "bg-[rgb(var(--accent-color)/0.18)] text-[rgb(var(--accent-color))]",
            )}
            // Not disabled: the keys' focus stays on it while the repaint runs.
            aria-disabled={cantGenerate || undefined}
            onClick={() => {
              if (!cantGenerate) queueApply();
            }}
          >
            <span className="inline-flex items-center gap-1.5">
              {generating ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {generating ? t("generating") : t("generate")}
            </span>
          </button>
        </div>
        {job.error != null ? (
          <div
            role="alert"
            className="mt-1.5 line-clamp-2 cursor-default text-[11px] leading-4 text-rose-300/80"
            title={job.error || undefined}
          >
            {job.error || t("failed")}
          </div>
        ) : null}
        {runningElsewhere ? (
          <div role="status" className="mt-1.5 text-[11px] leading-4 text-muted2">{runningElsewhere}</div>
        ) : null}
      </div>

      {editingStyleId ? (
        <EditStyleModal
          title={editingStyleId === "new" ? t("newStyle") : t("editStyle")}
          draft={styleDraft}
          onChange={setStyleDraft}
          onSave={saveStyleDraft}
          onClose={resetDraft}
        />
      ) : null}

      {providerModalState && (providerModalState.mode === "new" || editingInstance) ? (
        <ProviderModal
          mode={providerModalState.mode}
          instances={providerInstances}
          instance={editingInstance}
          onSave={handleSaveProvider}
          onDelete={handleDeleteProvider}
          onClose={() => setProviderModalState(null)}
        />
      ) : null}
    </div>
  );
}
