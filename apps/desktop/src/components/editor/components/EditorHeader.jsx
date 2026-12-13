// Editor top bar: source label + edited badge + dimensions readout, then
// Save As, Overwrite and Close on the right, with the "add to <folder>" box
// before them when the editor was opened from a folder. Purely presentational:
// the parent computes `dimsLabel` and passes flags. Extracted from EditorOverlay
// (Phase 4). The three columns are in index.css (4c).

import { Download, Loader, Save, X } from "lucide-react";
import ExportPresetPicker from "../../ExportPresetPicker";
import { Button, Checkbox } from "../../../ui";
import { shortcutLabel, useShortcuts } from "../../../shortcuts/store";

// One of the two saves. `saving`: this one is going on (a full-size save of a
// 100 MP photo takes seconds: show it working). The spinner turns in steps, not
// smoothly (index.css .spinner-steps says why).
function SaveButton({ icon: Icon, label, title, secondary = false, saving, disabled, onClick, t }) {
  return (
    <Button
      variant="tint"
      pill
      size="sm"
      className="shrink-0"
      data-secondary={secondary || undefined}
      onClick={() => void onClick()}
      disabled={disabled}
      title={title}
    >
      {saving ? <Loader className="spinner-steps h-3.5 w-3.5" data-saving-spinner="true" /> : <Icon className="h-3.5 w-3.5" />}
      {saving ? t("overlay.saving") : label}
    </Button>
  );
}

// `offersOverwrite`: a photo has a file to write back to (not on the web);
// `canOverwrite`: this one's format is one an edit is saved in, and the edit is saved at
// its own size; `overwriteReason`: why one of such a format can't be ("size"), or null.
export default function EditorHeader({
  sourceLabel, edited, dimsLabel, saving, ready, offersOverwrite, canOverwrite, overwriteReason = null, hasChanges,
  onSaveAs, onOverwrite, onClose, t, choosing, showPresets, split,
  folder, addToFolder, onAddToFolderChange,
}) {
  useShortcuts();
  const withKey = (label, ...ids) => {
    const key = ids.filter(Boolean).map(shortcutLabel).filter(Boolean).join(" / ");
    return key ? `${label} (${key})` : label;
  };
  const busy = !!saving || choosing || !ready;
  return (
    <div className="relative flex h-11 shrink-0 items-center justify-center border-b border-border/60 bg-chrome px-4">
      <div className="editor-header-title flex min-w-0 items-center gap-2 text-[12px]">
        <span className="min-w-[64px] max-w-[40vw] shrink-[1000] truncate text-muted2">{sourceLabel}</span>
        {edited ? <span className="shrink-0 text-[11px] text-muted2/60">{t("overlay.edited")}</span> : null}
        {dimsLabel ? <span className="min-w-0 truncate text-[11px] text-muted2/60">{dimsLabel}</span> : null}
      </div>
      <div className="editor-header-actions flex items-center gap-1">
        {folder ? (
          <Checkbox
            className="mr-2 max-w-[240px]"
            label={t("overlay.addToFolder", { name: folder.name })}
            checked={addToFolder}
            onChange={onAddToFolderChange}
            testId="editor-add-to-folder"
          />
        ) : null}
        {showPresets && <ExportPresetPicker disabled={busy} />}
        <SaveButton
          icon={Download}
          label={choosing ? t("exports.waiting", { ns: "settings" }) : offersOverwrite ? t("overlay.saveAs") : t("overlay.saveButton")}
          title={withKey(offersOverwrite ? t("overlay.saveAs") : t("overlay.save"),
            offersOverwrite && "editor.saveAs", !split && "app.export")}
          secondary={offersOverwrite && canOverwrite}
          saving={saving === "saveAs"}
          disabled={busy}
          onClick={onSaveAs}
          t={t}
        />
        {offersOverwrite ? (
          <SaveButton
            icon={Save}
            label={t("overlay.overwrite")}
            title={canOverwrite
              ? withKey(t("overlay.overwrite"), "editor.save")
              : t(overwriteReason ? `overlay.overwriteRefused.${overwriteReason}` : "overlay.overwriteUnsupported")}
            secondary={!canOverwrite}
            saving={saving === "overwrite"}
            disabled={busy || !canOverwrite || !hasChanges}
            onClick={onOverwrite}
            t={t}
          />
        ) : null}
        <Button variant="icon" size="sm" className="text-muted2" onClick={onClose} title={t("overlay.close")}>
          <X className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}
