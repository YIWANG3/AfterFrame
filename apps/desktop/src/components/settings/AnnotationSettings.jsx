// AI tab — Auto-annotation. Multiple saved provider configs; one is active.
// Each provider is { id, name, type, baseUrl?, model } and the API key is
// stored separately, namespaced by the provider's id. The "chatgpt" type has
// no key: it runs on the ChatGPT account signed in here (one per app, kept by
// the main process, electron/chatgptAccount.js).
//
// Settings shape:
//   settings.aiAnnotation = {
//     providers: [...], activeProviderId,
//     languages, autoOnImport, maxTags, maxCaptionChars, customInstructions
//   }

import api from "../../api";
import LibraryAnnotation from "./LibraryAnnotation";
import {
  ANNOTATION_KEY_REQUIRED, DEFAULT_HOST_URL, DEFAULT_MODEL, PROVIDER_TYPE_LABEL,
  activeAnnotationProvider, annotationSettings, currentModel, requiresAnnotationKey,
} from "../../../shared/annotationProviders.mjs";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, AlertCircle, RefreshCw, Plus, Pencil, Trash2, X } from "lucide-react";
import { AdvancedOptions, Button, cx, Modal, TextArea } from "../../ui";
import { chatgptErrorMessage } from "../../utils/chatgptError";
import { confirm } from "../confirm";
import {
  Group, FieldRow, Toggle, TextInput, NumberInput, Select,
  Chip, SecondaryButton, Callout, ActiveRadio, IconActionButton,
} from "./SettingsPrimitives";

// Only legacy providers have a dedicated Ollama entry. New ones use
// "Custom endpoint…" with its OpenAI-compatible base URL.
// OpenAI is desktop-only: api.openai.com sends
// no CORS headers, so the web build's direct fetch can never reach it.
const PROVIDER_TYPES = [
  {
    label: "First-party APIs",
    options: [
      { value: "anthropic", label: "Anthropic (Claude)" },
      { value: "openai", label: "OpenAI", desktopOnly: true },
      // Sign-in needs a loopback callback and the system browser.
      { value: "chatgpt", label: "ChatGPT account", desktopOnly: true },
      { value: "google", label: "Google (Gemini)" },
    ],
  },
  {
    label: "Other (OpenAI-compatible)",
    options: [
      { value: "openai_compatible", label: "Custom endpoint…" },
      { value: "ollama", label: "Ollama", legacyOnly: true },
    ],
  },
];

const IS_LOCAL_OR_CUSTOM = (t) => t === "ollama" || t === "openai_compatible";

// Provider types supported by the sidecar adapters. Google is in the UI
// for future-proofing but currently sent through openai_compatible.
const SIDECAR_PROVIDER = (t) => {
  if (t === "anthropic") return "anthropic";
  if (t === "chatgpt") return "chatgpt";
  if (t === "openai" || t === "openai_compatible" || t === "ollama") return "openai_compatible";
  return "openai_compatible";
};

function newProviderTemplate(type = "anthropic") {
  return {
    id: crypto.randomUUID(),
    name: "",
    type,
    baseUrl: DEFAULT_HOST_URL[type] || "",
    model: DEFAULT_MODEL[type] || "",
  };
}

function notifySettingsChanged(settings) {
  const hasProvider = !!activeAnnotationProvider(settings);
  window.dispatchEvent(new CustomEvent("annotation-settings:changed", { detail: { hasProvider, settings } }));
}

// Two names for one model: Anthropic lists it by the one, and the other may be
// saved. The one saved stays. Other services' names are their own.
const HAIKU = ["claude-haiku-4-5", "claude-haiku-4-5-20251001"];
function withSavedName(models, { type, model }) {
  if (type !== "anthropic" || !HAIKU.includes(model) || models.some(({ id }) => id === model)) return models;
  return models.map((m) => HAIKU.includes(m.id) ? { ...m, id: model } : m);
}

// The draft's model where the list has it, else the one to start with.
function listedModel(models, draft) {
  if (withSavedName(models, draft).some(({ id }) => id === draft.model)) return draft.model;
  return (models.find(({ id }) => id === currentModel(draft))
    || models.find((m) => m.preferred || m.id === DEFAULT_MODEL[draft.type]) || models[0]).id;
}

// Apply bridge replies in the order of the user's changes. One failed
// request must not prevent the next one from running. The queue outlives the
// panel: closing Settings leaves the changes not sent yet in it, and a panel
// opened meanwhile reads after them.
let requests = Promise.resolve();
function enqueue(operation) {
  const result = requests.then(operation);
  requests = result.catch(() => {});
  return result;
}

export default function AnnotationSettings({ catalogPath, initialConnection, onReturn }) {
  const { t } = useTranslation("settings");
  const [settings, setSettings] = useState(null);
  const [editing, setEditing] = useState(() => initialConnection
    ? { provider: newProviderTemplate(initialConnection), mode: "add" } : null);
  // When opened from a photo, finishing or cancelling the existing editor
  // returns to the preview decision. Opening Settings directly is unchanged.
  useEffect(() => {
    if (initialConnection && !editing) onReturn();
  }, [editing, initialConnection, onReturn]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [writeError, setWriteError] = useState(null);
  const saved = useRef(null);
  const pending = useRef(new Set());

  useEffect(() => {
    if (loadFailed) return;
    let cancelled = false;
    void enqueue(() => api.getAnnotationSettings()).then((stored) => {
      if (cancelled) return;
      saved.current = annotationSettings(stored);
      setSettings(saved.current);
    }, () => { if (!cancelled) setLoadFailed(true); });
    return () => { cancelled = true; };
  }, [loadFailed]);

  // Keep typing responsive without letting a failed write, or an older
  // response, replace the provider list or discard newer keystrokes.
  function showPending() {
    setSettings(Object.assign({}, saved.current, ...pending.current));
  }

  // What was saved is taken from the event, by whichever panel is open: "Delete
  // provider?" outlives the one that asked it when Settings is closed and opened again.
  // Not before the first read, which waits for all that is still being saved: shown
  // earlier, what is typed would be written over by it.
  const onSaved = useEffectEvent(({ detail }) => {
    if (!detail?.settings || !saved.current) return;
    saved.current = detail.settings;
    showPending();
  });
  useEffect(() => {
    const take = (event) => onSaved(event);
    window.addEventListener("annotation-settings:changed", take);
    return () => window.removeEventListener("annotation-settings:changed", take);
  }, []);

  async function persist(patch) {
    pending.current.add(patch);
    showPending();
    try {
      const stored = annotationSettings(await enqueue(() => api.saveAnnotationSettings(patch)));
      setWriteError(null);
      notifySettingsChanged(stored);
    } catch {
      setWriteError(t("annotation.settingsSaveFailed"));
    } finally {
      pending.current.delete(patch);
      showPending();
    }
  }

  if (loadFailed) return (
    <div role="alert" className="flex items-center gap-2 text-[12px] text-error">
      {t("annotation.settingsReadFailed")}
      <SecondaryButton onClick={() => setLoadFailed(false)}>{t("annotation.retry")}</SecondaryButton>
    </div>
  );
  if (!settings) return <div className="text-[12px] text-muted">{t("annotation.loading")}</div>;
  const activeId = activeAnnotationProvider(settings)?.id;

  function startAdd() {
    setEditing({ provider: newProviderTemplate(), mode: "add" });
  }
  function startEdit(provider) {
    setEditing((current) => current || { provider: { ...provider }, mode: "edit" });
  }
  function cancelEdit() {
    setEditing(null);
  }
  async function commitProvider(change) {
    const next = await enqueue(() => api.updateAnnotationProvider(change));
    if (!Array.isArray(next?.providers)) throw new Error("Annotation provider was not saved.");
    setWriteError(null);
    notifySettingsChanged(next);
  }
  async function saveProvider(provider, apiKey) {
    await commitProvider({ kind: editing.mode, provider, apiKey });
    setEditing(null);
  }
  async function deleteProvider(provider) {
    const ok = await confirm({
      title: t("annotation.deleteConfirm", { name: provider.name || provider.type }),
      confirmLabel: t("annotation.delete"), cancelLabel: t("actions.cancel", { ns: "common" }), danger: true,
    });
    if (!ok) return;
    setDeleting(true);
    try {
      await commitProvider({ kind: "remove", id: provider.id });
    } catch {
      setWriteError(t("annotation.deleteFailed"));
    } finally {
      setDeleting(false);
    }
  }
  async function setActive(provider) {
    try {
      await commitProvider({ kind: "activate", id: provider.id });
    } catch (error) {
      // Older versions could leave an entry without its required key.
      if (error?.message?.includes(ANNOTATION_KEY_REQUIRED)) return startEdit(provider);
      setWriteError(t("annotation.settingsSaveFailed"));
    }
  }

  return (
    <div>
      <Group
        title={t("annotation.providersTitle")}
        subtitle={t("annotation.providersSubtitle")}
      >
        {settings.providers.length === 0 ? (
          <div className="px-1 py-6 text-center text-[11px] text-muted2">
            {t("annotation.noProviders")}
          </div>
        ) : (
          <fieldset disabled={deleting} className="min-w-0 py-3">
            {settings.providers.map((p) => (
              <ProviderRow
                key={p.id}
                provider={p}
                active={activeId === p.id}
                onActivate={() => p.keyRemoved ? startEdit(p) : setActive(p)}
                onEdit={() => startEdit(p)}
                onDelete={() => deleteProvider(p)}
              />
            ))}
          </fieldset>
        )}
        {writeError && <div role="alert" className="text-[11px] text-error">{writeError}</div>}
        <div className="py-3">
          <SecondaryButton onClick={startAdd} disabled={deleting}>
            <span className="inline-flex items-center gap-1"><Plus className="h-3 w-3" /> {t("annotation.addNewProvider")}</span>
          </SecondaryButton>
        </div>
      </Group>

      {editing && (
        <ProviderEditor
          initial={editing.provider}
          mode={editing.mode}
          onCancel={cancelEdit}
          onSave={saveProvider}
        />
      )}

      <Group
        title={t("annotation.behaviorTitle")}
        subtitle={t("annotation.behaviorSubtitle")}
      >
        {api.has("annotationImportPolicy") ? (
          <LibraryAnnotation key={catalogPath} catalogPath={catalogPath} editorOpen={!!editing} />
        ) : (
          <FieldRow label={t("annotation.autoOnImport")} hint={t("annotation.autoOnImportHint")}>
            <Toggle on={settings.autoOnImport} onChange={(v) => persist({ autoOnImport: v })} />
          </FieldRow>
        )}

        <FieldRow
          label={t("annotation.tagLanguages")}
          hint={t("annotation.tagLanguagesHint")}
        >
          <Chip on={settings.languages.includes("en")} onClick={() => toggleLang("en")}>English</Chip>
          <Chip on={settings.languages.includes("zh")} onClick={() => toggleLang("zh")}>中文</Chip>
        </FieldRow>

        <FieldRow
          label={t("annotation.customInstructions")}
          hint={t("annotation.customInstructionsHint")}
          stack
        >
          <TextArea
            value={settings.customInstructions || ""}
            onChange={(v) => persist({ customInstructions: v })}
            rows={3}
            placeholder={t("annotation.optional")}
          />
        </FieldRow>

        <AdvancedOptions label={t("annotation.advanced")}>
          <FieldRow
            label={t("annotation.maxTags")}
            hint={t("annotation.maxTagsHint")}
          >
            <NumberInput ariaLabel={t("annotation.maxTags")} size="md" className="w-[72px]" value={settings.maxTags} min={1} max={50} onChange={(v) => persist({ maxTags: v })} />
          </FieldRow>

          <FieldRow
            label={t("annotation.maxDescLength")}
            hint={t("annotation.maxDescLengthHint")}
          >
            <NumberInput
              ariaLabel={t("annotation.maxDescLength")}
              size="md"
              className="w-[72px]"
              value={settings.maxCaptionChars}
              min={40}
              max={1000}
              step={10}
              onChange={(v) => persist({ maxCaptionChars: v })}
              suffix={t("annotation.chars")}
            />
          </FieldRow>

          <FieldRow
            label={t("annotation.videoFrameInterval")}
            hint={t("annotation.videoFrameIntervalHint")}
          >
            <NumberInput
              ariaLabel={t("annotation.videoFrameInterval")}
              size="md"
              className="w-[72px]"
              value={settings.videoFrameInterval}
              min={0}
              max={3600}
              step={10}
              onChange={(v) => persist({ videoFrameInterval: v })}
              suffix={t("annotation.seconds")}
            />
          </FieldRow>

          <FieldRow
            label={t("annotation.maxWorkers")}
            hint={t("annotation.maxWorkersHint")}
          >
            <NumberInput
              ariaLabel={t("annotation.maxWorkers")}
              size="md"
              className="w-[72px]"
              value={settings.maxWorkers}
              min={1}
              max={16}
              onChange={(v) => persist({ maxWorkers: v })}
            />
          </FieldRow>
        </AdvancedOptions>
      </Group>

    </div>
  );

  function toggleLang(code) {
    const has = settings.languages.includes(code);
    const next = has ? settings.languages.filter((x) => x !== code) : [...settings.languages, code];
    if (next.length === 0) return;
    persist({ languages: next });
  }
}

/* ─── Provider row in the list ───────────────────────────────────────── */

function ProviderRow({ provider, active, onActivate, onEdit, onDelete }) {
  const { t } = useTranslation("settings");
  return (
    <div
      className={cx(
        "mb-1.5 flex items-center gap-3 rounded-[8px] px-3 py-2.5 transition-colors last:mb-0 bg-[var(--sub-card)]",
        active ? "shadow-[inset_0_0_0_1.5px_rgb(var(--accent-color))]" : "",
      )}
    >
      <ActiveRadio
        active={active}
        onClick={onActivate}
        title={provider.keyRemoved ? t("annotation.enterKey") : active ? t("annotation.active") : t("annotation.setActive")}
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-[12px] font-medium text-text">
            {provider.name || PROVIDER_TYPE_LABEL[provider.type] || provider.type}
          </span>
          {active && (
            <span className="rounded bg-accent/15 px-1.5 py-0.5 text-[10px] font-medium text-accent">
              {t("providers.active")}
            </span>
          )}
          {provider.keyRemoved && <span className="text-[11px] text-muted">{t("annotation.needsKey")}</span>}
        </div>
        <div className="mt-0.5 truncate text-[11px] text-muted2">
          {PROVIDER_TYPE_LABEL[provider.type] || provider.type}
          {provider.model ? ` · ${provider.model}` : ""}
          {provider.baseUrl ? ` · ${provider.baseUrl}` : ""}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <IconActionButton
          onClick={onEdit}
          title={t("annotation.edit")}
        >
          <Pencil className="h-3 w-3" />
        </IconActionButton>
        <IconActionButton
          onClick={onDelete}
          title={t("annotation.delete")}
          danger
        >
          <Trash2 className="h-3 w-3" />
        </IconActionButton>
      </div>
    </div>
  );
}

/* ─── Provider editor (add + edit form) ──────────────────────────────── */

function ProviderEditor({ initial, mode, onCancel, onSave }) {
  const { t } = useTranslation("settings");
  const localizedProviderTypes = useMemo(() => PROVIDER_TYPES.map((g) => ({
    ...g,
    label: g.label === "First-party APIs" ? t("annotation.typeGroupFirstParty")
      : g.label === "Other (OpenAI-compatible)" ? t("annotation.typeGroupOther")
      : g.label,
    options: g.options
      .filter((o) => !o.desktopOnly || !api.capabilities.web)
      .filter((o) => !o.legacyOnly || o.value === initial.type)
      .map((o) => (o.value === "openai_compatible"
        ? { ...o, label: t("annotation.typeCustomEndpoint") }
        : o.value === "chatgpt"
          ? { ...o, label: t("annotation.typeChatgpt") }
          : o)),
  })), [initial.type, t]);
  const [draft, setDraft] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [keyValue, setKeyValue] = useState("");
  const [clearKey, setClearKey] = useState(false);
  const [keyStatus, setKeyStatus] = useState(mode === "edit" && initial.type !== "chatgpt" ? "checking" : "empty");
  const testVersion = useRef(0);
  const modelVersion = useRef(0);
  const [testState, setTestState] = useState(null);
  const [fetchedModels, setFetchedModels] = useState([]);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [fetchModelsError, setFetchModelsError] = useState(null);
  const isChatgpt = draft.type === "chatgpt";
  const [account, setAccount] = useState(null); // ChatGPT: { signedIn, email, planUsage, signingIn }
  const accountReady = isChatgpt && !!account?.signedIn && !!account?.planUsage;

  // The stored key never fills the input. A late status result cannot
  // overwrite a draft the user has already started typing.
  useEffect(() => {
    if (keyStatus !== "checking") return;
    if (!api.has("hasAnnotationKey")) {
      setKeyStatus("error");
      return;
    }
    let cancelled = false;
    void api.hasAnnotationKey(initial.id).then(
      (hasKey) => { if (!cancelled) setKeyStatus(hasKey ? "saved" : "empty"); },
      () => { if (!cancelled) setKeyStatus("error"); },
    );
    return () => { cancelled = true; };
  }, [initial.id, keyStatus]);

  function update(patch) {
    setSaveError(null);
    setDraft((d) => ({ ...d, ...patch }));
  }

  const isLocal = IS_LOCAL_OR_CUSTOM(draft.type);
  const showHostUrl = isLocal;

  function resetProbes() {
    testVersion.current++;
    modelVersion.current++;
    setTestState(null);
    setFetchedModels([]);
    setFetchingModels(false);
    setFetchModelsError(null);
  }

  function changeKey(value, clear = false) {
    // Clearing a previous API key while switching to ChatGPT has no
    // bearing on the account's own, possibly still loading, model list.
    if (!isChatgpt) resetProbes();
    setSaveError(null);
    setKeyValue(value);
    setClearKey(clear);
  }

  const hasKey = keyStatus === "saved";
  const apiKey = clearKey ? "" : keyValue.trim() || null;
  const deactivate = clearKey && requiresAnnotationKey(draft.type);
  // A different destination must never receive the old key implicitly.
  const changedEndpoint = draft.type !== initial.type || (draft.baseUrl || "") !== (initial.baseUrl || "");
  const needsKeyChoice = hasKey && changedEndpoint && apiKey === null;
  const probe = {
    providerId: draft.id,
    provider: SIDECAR_PROVIDER(draft.type),
    apiKey: apiKey ?? (changedEndpoint ? "" : null),
    baseUrl: draft.baseUrl || null,
  };

  const sentElsewhere = ({ address }) => t("annotation.sentElsewhere", { address });

  async function handleTest() {
    if (!api.has("testAnnotationConnection")) {
      setTestState({ ok: false, error: t("annotation.restartHandlers") });
      return;
    }
    const version = ++testVersion.current;
    setTestState("running");
    try {
      const result = await api.testAnnotationConnection(probe);
      if (version !== testVersion.current) return;
      setTestState(result || { ok: false, error: t("annotation.emptyResponse") });
    } catch {
      if (version === testVersion.current) setTestState({ ok: false, error: t("annotation.testFailed") });
    }
  }

  async function handleFetchModels() {
    if (!api.has("listAnnotationModels")) {
      setFetchModelsError(t("annotation.restartHandlers"));
      return;
    }
    const version = ++modelVersion.current;
    setFetchingModels(true);
    setFetchModelsError(null);
    try {
      const result = await api.listAnnotationModels(probe);
      if (version !== modelVersion.current) return;
      if (result?.ok && Array.isArray(result.models)) {
        // One about to be shut down is listed until then, but saving it gives the one in its place.
        const models = result.models.filter((m) => currentModel({ ...draft, model: m.id }) === m.id);
        setFetchedModels(models);
        // By the model as it is now: another may have been typed meanwhile.
        if (models.length > 0) setDraft((d) => ({ ...d, model: listedModel(models, d) }));
      } else {
        setFetchModelsError(result?.reason === "elsewhere" ? sentElsewhere(result)
          : chatgptErrorMessage(t, result?.code) || result?.error || t("annotation.fetchModelsFailed"));
      }
    } catch {
      if (version === modelVersion.current) setFetchModelsError(t("annotation.fetchModelsFailed"));
    } finally {
      if (version === modelVersion.current) setFetchingModels(false);
    }
  }

  // A ChatGPT account that can annotate lists its models straight away.
  useEffect(() => {
    if (accountReady) void handleFetchModels();
    // handleFetchModels reads the draft it was rendered with; only a newly
    // ready account should trigger it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountReady]);

  async function handleSubmit() {
    if (saving) return;
    if (!api.has("updateAnnotationProvider")) {
      setSaveError(t("annotation.restartHandlers"));
      return;
    }
    const hasEffectiveKey = apiKey === null ? hasKey && !changedEndpoint : !!apiKey;
    if (requiresAnnotationKey(draft.type) && !deactivate && !hasEffectiveKey) {
      setSaveError(t("annotation.keyRequired"));
      return;
    }
    const cleaned = {
      ...draft,
      name: (draft.name || "").trim() || PROVIDER_TYPE_LABEL[draft.type] || draft.type,
    };
    setSaving(true);
    setSaveError(null);
    try {
      await onSave(cleaned, apiKey);
    } catch {
      setSaveError(t("annotation.saveFailed"));
      setSaving(false);
    }
  }

  const providerLabel = PROVIDER_TYPE_LABEL[draft.type] || draft.type;
  const title = mode === "add" ? t("annotation.newProvider") : t("annotation.editProvider");
  const keyReady = keyStatus === "saved" || keyStatus === "empty";
  const canSave = keyReady && !needsKeyChoice && !fetchingModels && (!isChatgpt || accountReady);

  return (
    <Modal
      onClose={saving ? undefined : onCancel}
      z="overlayTop"
      size="w-full max-w-[560px]"
      cardProps={{ role: "dialog", "aria-modal": true, "aria-label": title, "aria-busy": saving }}
    >
      <fieldset disabled={saving} className="max-h-[80vh] min-w-0 overflow-y-auto px-4 py-4">
        <div className="mb-3 flex items-center justify-between gap-3">
          <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted2">
            {title}
          </div>
          <Button variant="icon" size="xs" className="text-muted2" onClick={onCancel} aria-label={t("close")}>
            <X className="h-4 w-4" />
          </Button>
        </div>

      <FieldRow label={t("annotation.displayName")} hint={t("annotation.displayNameHint")}>
        <TextInput
          size="md"
          aria-label={t("annotation.displayName")}
          value={draft.name}
          onChange={(v) => update({ name: v })}
          placeholder={providerLabel}
          className="w-[260px]"
        />
      </FieldRow>

      <FieldRow label={t("annotation.type")}>
        <Select
          size="md"
          aria-label={t("annotation.type")}
          value={draft.type}
          onChange={(nextType) => {
            resetProbes();
            setKeyValue("");
            setAccount(null);
            update({
              type: nextType,
              baseUrl: DEFAULT_HOST_URL[nextType] || "",
              model: DEFAULT_MODEL[nextType] || "",
            });
          }}
          options={localizedProviderTypes}
        />
      </FieldRow>

      {showHostUrl && (
        <FieldRow
          label={t("annotation.hostUrl")}
          hint={api.capabilities.web
            ? `${t("annotation.hostUrlHint")} ${t("desktop.corsNotice", { ns: "common" })}`
            : t("annotation.hostUrlHint")}
        >
          <TextInput
            size="md"
            aria-label={t("annotation.hostUrl")}
            value={draft.baseUrl || ""}
            onChange={(v) => { resetProbes(); update({ baseUrl: v }); }}
            monospace
            className="w-[280px]"
            placeholder="https://openrouter.ai/api/v1"
          />
        </FieldRow>
      )}

      {isChatgpt && (
        <FieldRow label={t("annotation.chatgptAccount")} hint={t("annotation.chatgptHint")} stack>
          <ChatgptAccount onStatus={setAccount} />
        </FieldRow>
      )}

      {(!isChatgpt || hasKey) && (
      <FieldRow
        label={t("annotation.apiKey")}
        hint={isChatgpt ? null : isLocal ? t("annotation.apiKeyHintLocal") : !api.capabilities.web && t("annotation.apiKeyHint")}
        stack
      >
        <div className="flex items-center gap-1.5">
          {!isChatgpt && (
            <TextInput
              size="md"
              type="password"
              autoComplete="new-password"
              aria-label={t("annotation.apiKey")}
              value={keyValue}
              onChange={(v) => changeKey(v)}
              monospace
              className="flex-1 min-w-0"
              placeholder={hasKey && !clearKey && !changedEndpoint
                ? t("annotation.savedKey") : isLocal ? t("annotation.noneForLocal") : "sk-…"}
            />
          )}
          {hasKey && (
            <SecondaryButton onClick={() => changeKey("", !clearKey)}>
              {clearKey ? t("annotation.undoClear") : t("annotation.clear")}
            </SecondaryButton>
          )}
        </div>
        {(clearKey || needsKeyChoice) && (
          <div role="status" className="mt-2 text-[11px] text-muted">
            {deactivate ? t("annotation.willDeactivate") : clearKey ? t("annotation.willClear") : t("annotation.changedEndpoint")}
          </div>
        )}
        {api.capabilities.web && (
          <div className="mt-2 text-[11px] leading-snug text-muted2">
            {t("desktop.byokNotice", { ns: "common" })}
          </div>
        )}
        {!isChatgpt && <div className="mt-2 flex items-center gap-2" role="status">
          <SecondaryButton onClick={handleTest} disabled={testState === "running"}>
            {testState === "running" ? t("annotation.testing") : t("annotation.testConnection")}
          </SecondaryButton>
          {testState && testState !== "running" && (
            testState.ok ? (
              <span className="inline-flex items-center gap-1 text-[11px] text-success">
                <Check className="h-3 w-3" /> {testState.info || t("annotation.reachable")}
              </span>
            ) : (
              <span className="inline-flex max-w-[400px] items-center gap-1 text-[11px] text-error">
                <AlertCircle className="h-3 w-3 shrink-0" />
                {testState.reason === "elsewhere"
                  ? <span>{sentElsewhere(testState)}</span>
                  : <span className="truncate" title={testState.error}>{testState.error}</span>}
              </span>
            )
          )}
        </div>}
      </FieldRow>
      )}

      <FieldRow
        label={t("annotation.model")}
        hint={isLocal && fetchedModels.length === 0 ? t("annotation.modelHintLocal") : null}
      >
        {fetchedModels.length > 0 ? (
          <Select
            size="md"
            aria-label={t("annotation.model")}
            value={draft.model || ""}
            onChange={(v) => update({ model: v })}
            options={withSavedName(fetchedModels, HAIKU.includes(draft.model) ? draft : { ...draft, model: initial.model })
              .map((m) => ({ value: m.id, label: m.label }))}
          />
        ) : (
          <TextInput
            size="md"
            aria-label={t("annotation.model")}
            value={draft.model || ""}
            onChange={(v) => update({ model: v })}
            monospace
            className="w-[260px]"
            placeholder={DEFAULT_MODEL[draft.type] || "model-id"}
          />
        )}
        <Button
          onClick={handleFetchModels}
          disabled={fetchingModels || (isChatgpt && !accountReady)}
          title={fetchingModels ? t("annotation.fetching") : (fetchedModels.length > 0 ? t("annotation.refreshModelList") : t("annotation.fetchModelList"))}
          variant="iconFilled"
          size="sm"
          className="shrink-0"
        >
          <RefreshCw className={`h-3 w-3 ${fetchingModels ? "animate-spin" : ""}`} />
        </Button>
      </FieldRow>
      {fetchModelsError && (
        <div className="-mt-1 pb-2 text-[11px] text-error">{fetchModelsError}</div>
      )}

      <div className="mt-2">
        <Callout>
          <strong className="font-semibold text-accent">{t("annotation.calloutTitle")}</strong>{/* The web version sends no coordinates (api/browser/annotation.js). */}
          {t("annotation.calloutBody", { provider: providerLabel, context: api.capabilities.web ? "web" : undefined })}
        </Callout>
      </div>

      </fieldset>

      <div className="flex items-center gap-2 border-t border-border/60 px-4 py-3">
        {keyStatus === "error" && (
          <div className="mr-auto flex items-center gap-2">
            <span role="alert" className="text-[11px] text-error">{t("annotation.keyReadFailed")}</span>
            <SecondaryButton onClick={() => setKeyStatus("checking")}>{t("annotation.retry")}</SecondaryButton>
          </div>
        )}
        {saveError && <span role="alert" className="mr-auto text-[11px] text-error">{saveError}</span>}
        <Button variant="primary" onClick={handleSubmit} disabled={saving || !canSave} aria-busy={saving || undefined}>
          {saving ? t("annotation.saving") : deactivate ? t("annotation.saveAndDeactivate") : t("annotation.saveAndUse")}
        </Button>
        <Button variant="secondary" onClick={onCancel} disabled={saving}>{t("annotation.cancel")}</Button>
      </div>
    </Modal>
  );
}

/* ─── ChatGPT account (the "chatgpt" provider type) ──────────────────── */

// Sign-in happens in the system browser; the call resolves when OpenAI
// sends it back (or on Cancel). The button's wording is OpenAI's.
function ChatgptAccount({ onStatus }) {
  const { t } = useTranslation("settings");
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const show = useCallback((next) => {
    setStatus(next);
    onStatus?.(next);
  }, [onStatus]);

  useEffect(() => {
    let cancelled = false;
    void api.getChatgptStatus().then((next) => { if (!cancelled) show(next); });
    return () => { cancelled = true; };
  }, [show]);

  async function signIn() {
    setError(null);
    setStatus((s) => ({ ...(s || {}), signingIn: true }));
    const result = await api.signInChatgpt();
    show(result);
    if (!result?.ok && result?.code !== "chatgpt_sign_in_cancelled") {
      setError(chatgptErrorMessage(t, result?.code || "chatgpt_sign_in_failed"));
    }
  }

  async function signOut() {
    setBusy(true);
    setError(null);
    try {
      show(await api.signOutChatgpt());
    } finally {
      setBusy(false);
    }
  }

  if (!status) return <div className="h-7" />;

  let body;
  if (status.signingIn) {
    body = (
      <div className="flex items-center gap-2">
        <span className="text-[12px] text-muted">{t("annotation.chatgptWaiting")}</span>
        <SecondaryButton onClick={() => api.cancelChatgptSignIn()}>{t("annotation.cancel")}</SecondaryButton>
      </div>
    );
  } else if (status.signedIn) {
    body = (
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 truncate text-[12px] text-text" data-testid="chatgpt-account">
          {status.planUsage
            ? t("annotation.chatgptSignedInAs", { email: status.email || "" })
            : t("annotation.chatgptNoPlan", { email: status.email || "" })}
        </span>
        {!status.planUsage && (
          <SecondaryButton onClick={signIn}>{t("annotation.chatgptAllow")}</SecondaryButton>
        )}
        {status.planUsage && (
          <SecondaryButton onClick={() => api.openExternal("https://chatgpt.com/settings/usage")}>
            {t("annotation.chatgptUsage")}
          </SecondaryButton>
        )}
        <SecondaryButton onClick={signOut} disabled={busy}>{t("annotation.chatgptSignOut")}</SecondaryButton>
      </div>
    );
  } else {
    body = (
      <SecondaryButton onClick={signIn}>{t("annotation.chatgptContinue")}</SecondaryButton>
    );
  }

  return (
    <div>
      {body}
      {error && (
        <div className="mt-2 inline-flex items-center gap-1 text-[11px] text-error">
          <AlertCircle className="h-3 w-3 shrink-0" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}
