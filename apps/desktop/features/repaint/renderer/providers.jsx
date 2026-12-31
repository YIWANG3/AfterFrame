/* AI provider registry + the create/edit credentials modal.
   Shared by the editor's AiRepaintPanel and Settings → AI Repaint —
   extracted so the settings tab no longer imports the whole editor panel.
   The registry lives in the repaint feature for now. */

import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { KeyRound, X } from "lucide-react";
import api from "../../../src/api";
import { Button, Modal, Select, TextInput } from "../../../src/ui";

function PanelLabel({ children }) {
  return <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted2">{children}</div>;
}

// To be shut down: gpt-image-2 on February 10, 2027, gemini-2.5-flash-image on March 15.
const OPENAI_MODELS = [
  { id: "gpt-image-2.6-sunburst", name: "GPT Image 2.6 Sunburst" },
  { id: "gpt-image-2.6-flare", name: "GPT Image 2.6 Flare" },
  { id: "gpt-image-2.5-sunburst", name: "GPT Image 2.5 Sunburst" },
  { id: "gpt-image-2.5-flare", name: "GPT Image 2.5 Flare" },
  { id: "gpt-image-2", name: "GPT Image 2" },
];

// `defaultModels` are offered until the provider has listed its own, and are of its documentation
// (December 2026). The first is the one in use until another is picked, the same as the sidecar's.
const PROVIDER_TYPES = [
  {
    type: "nanobanana",
    label: "Nanobanana",
    capability: "Image repaint",
    placeholder: "nb_live_xxx...",
    defaultModels: [
      { id: "gemini-3-pro-image", name: "Nano Banana Pro" },
      { id: "gemini-nano-banana-3", name: "Nano Banana 3" },
      { id: "gemini-nano-banana-2.1", name: "Nano Banana 2.1" },
      { id: "gemini-3.1-flash-image", name: "Nano Banana 2" },
      { id: "gemini-3.1-flash-lite-image", name: "Nano Banana 2 Lite" },
      { id: "gemini-2.5-flash-image", name: "Nano Banana" },
    ],
  },
  {
    type: "openai",
    label: "OpenAI (GPT Image)",
    capability: "Image edit & repaint",
    placeholder: "sk-xxx...",
    defaultModels: OPENAI_MODELS,
  },
  {
    type: "openai_compatible",
    label: "OpenAI Compatible",
    capability: "Custom OpenAI-compatible endpoint",
    placeholder: "sk-xxx...",
    authFields: ["base_url", "token"],
    placeholders: { base_url: "https://your-server.com/v1", token: "API Key" },
    defaultModels: OPENAI_MODELS,
  },
  {
    type: "jimeng",
    label: "即梦 (Jimeng)",
    capability: "Image generation & editing",
    authFields: ["access_key_id", "secret_access_key"],
    placeholders: { access_key_id: "Access Key ID", secret_access_key: "Secret Access Key" },
    defaultModels: [
      { id: "jimeng_t2i_v40", name: "即梦 图片生成 4.0" },
      { id: "jimeng_seedream46_cvtob", name: "即梦 图片生成 4.6" },
      { id: "jimeng_i2i_seed3_tilesr_cvtob", name: "即梦 智能超清" },
    ],
  },
  {
    // Newer Seedream models live on 方舟 (Ark), an OpenAI-style JSON API with
    // its own API Key — a separate credential from the jimeng AK/SK pair.
    type: "ark",
    label: "火山方舟 (Seedream)",
    capability: "Image generation & editing",
    placeholder: "Ark API Key",
    defaultModels: [
      { id: "doubao-seedream-5-5-261028", name: "Seedream 5.5" },
      { id: "doubao-seedream-5-0-pro-260628", name: "Seedream 5.0 Pro" },
      { id: "doubao-seedream-5-0-flash-260915", name: "Seedream 5.0 Flash" },
      { id: "doubao-seedream-4-0-260415", name: "Seedream 4.0" },
    ],
  },
];

export function getProviderType(typeKey) {
  return PROVIDER_TYPES.find((t) => t.type === typeKey) || null;
}

/** Whether 4K is among the resolutions the model has. Of Ark's, Seedream 4.0 alone has it. */
export const has4K = (typeKey, modelId) => typeKey !== "ark" || /seedream-4-/.test(modelId);

function generateInstanceId() {
  return `p_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function generateInstanceName(typeKey, existingInstances) {
  const tmpl = getProviderType(typeKey);
  const base = tmpl?.label || typeKey;
  const sameType = existingInstances.filter((p) => p.type === typeKey);
  if (sameType.length === 0) return base;
  return `${base} ${sameType.length + 1}`;
}

export function ProviderModal({
  mode,          // "new" | "edit"
  instances,     // all existing instances (for auto-naming)
  instance,      // existing instance when mode=edit, null for new
  onSave,        // (instance, tokenValue) => void
  onDelete,      // (instanceId) => void
  onClose,
}) {
  const { t } = useTranslation("settings");
  const [selectedType, setSelectedType] = useState(instance?.type || PROVIDER_TYPES[0].type);
  const [name, setName] = useState(
    instance?.name || (mode === "new" ? generateInstanceName(PROVIDER_TYPES[0].type, instances) : ""),
  );
  const [tokenValue, setTokenValue] = useState("");
  const [modelId, setModelId] = useState(instance?.model || "");
  const [hasExistingToken, setHasExistingToken] = useState(false);

  // Load existing token when editing
  useEffect(() => {
    if (mode === "edit" && instance?.id) {
      void (async () => {
        const stored = await api.getAiProviderToken(instance.id);
        if (stored?.token) {
          setTokenValue(stored.token);
          setHasExistingToken(true);
        }
      })();
    }
  }, [mode, instance?.id]);

  // Auto-update name when type changes in new mode
  function handleTypeChange(nextType) {
    setSelectedType(nextType);
    if (mode === "new") {
      setName(generateInstanceName(nextType, instances));
      // Another provider's key is not for this one to see.
      setTokenValue("");
      setModelId("");
    }
  }

  const tmpl = getProviderType(selectedType);
  const isMultiField = Boolean(tmpl?.authFields);
  // A service may not list all it has, or anything.
  const isAnyModel = selectedType === "openai_compatible";

  const parsedFields = useMemo(() => {
    if (!isMultiField) return {};
    try { return JSON.parse(tokenValue || "{}"); } catch { return {}; }
  }, [tokenValue, isMultiField]);

  function updateField(fieldName, value) {
    const next = { ...parsedFields, [fieldName]: value };
    setTokenValue(JSON.stringify(next));
  }

  function handleSave() {
    const trimmedName = name.trim();
    if (!trimmedName) return;
    // Validate credentials
    if (isMultiField) {
      try {
        const parsed = JSON.parse(tokenValue || "{}");
        if (tmpl.authFields.some((f) => !parsed[f]?.trim())) return;
      } catch { return; }
    } else {
      if (!tokenValue.trim() && !hasExistingToken) return;
    }

    const inst = mode === "edit"
      ? { ...instance, name: trimmedName }
      : { id: generateInstanceId(), type: selectedType, name: trimmedName };
    if (isAnyModel) inst.model = modelId.trim();

    onSave(inst, tokenValue.trim() || null);
  }

  return (
    <Modal onClose={onClose} z="overlayTop">
      <div>
        <div className="px-4 py-4">
          <div className="flex items-center justify-between gap-3">
            <PanelLabel>{mode === "new" ? t("providers.newProvider") : t("providers.editProvider")}</PanelLabel>
            <Button
              variant="icon"
              size="xs"
              className="text-muted2"
              onClick={onClose}
            >
              <X className="h-4 w-4" />
            </Button>
          </div>

          {mode === "new" && (
            <label className="mt-3 block">
              <div className="mb-1 text-[11px] text-muted">{t("providers.type")}</div>
              <Select size="lg" className="w-full" value={selectedType} onChange={handleTypeChange}>
                {PROVIDER_TYPES.filter((t) => api.can("aiRepaintMultiProvider") || t.type === "nanobanana").map((t) => (
                  <option key={t.type} value={t.type}>{t.label}</option>
                ))}
              </Select>
            </label>
          )}

          {mode === "edit" && (
            <div className="mt-3 text-[11px] text-muted">
              {t("providers.typeLabel", { type: tmpl?.label || instance?.type })}
            </div>
          )}

          <label className="mt-3 block">
            <div className="mb-1 text-[11px] text-muted">{t("providers.name")}</div>
            <TextInput
              size="lg"
              className="w-full"
              value={name}
              onChange={setName}
              placeholder={t("providers.providerName")}
              autoFocus={mode === "new"}
            />
          </label>

          <div className="mt-4">
            <PanelLabel>{isMultiField ? t("providers.credentials") : t("providers.apiToken")}</PanelLabel>
          </div>

          {isMultiField ? (
            <div className="mt-2 space-y-2">
              {tmpl.authFields.map((field) => (
                <TextInput
                  key={field}
                  size="lg"
                  leading={<KeyRound className="h-4 w-4" />}
                  value={parsedFields[field] || ""}
                  onChange={(v) => updateField(field, v)}
                  placeholder={tmpl.placeholders?.[field] || field}
                />
              ))}
            </div>
          ) : (
            <TextInput
              size="lg"
              className="mt-2"
              leading={<KeyRound className="h-4 w-4" />}
              value={tokenValue}
              onChange={setTokenValue}
              placeholder={tmpl?.placeholder || t("providers.apiKeyPlaceholder")}
            />
          )}
          {hasExistingToken && !tokenValue.trim() && (
            <div className="mt-1 text-[11px] text-muted">{t("providers.savedNote")}</div>
          )}
          {isAnyModel && (
            <label className="mt-3 block">
              <div className="mb-1 text-[11px] text-muted">{t("repaint:model")}</div>
              <TextInput size="lg" className="w-full" value={modelId} onChange={setModelId} placeholder={t("repaint:modelTyped")} />
            </label>
          )}
          {api.capabilities.web && (
            <div className="mt-2 text-[11px] leading-snug text-muted2">
              {t("desktop.byokNotice", { ns: "common" })}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 border-t border-border/60 px-4 py-3">
          <Button variant="primary" onClick={handleSave}>
            {mode === "new" ? t("providers.create") : t("providers.save")}
          </Button>
          {mode === "edit" && (
            <Button variant="danger" onClick={() => onDelete(instance.id)}>
              {t("providers.delete")}
            </Button>
          )}
          <Button variant="secondary" onClick={onClose}>
            {t("providers.cancel")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
