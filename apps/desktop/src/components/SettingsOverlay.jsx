import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { X, Cpu, Download, FolderOpen, Info, Languages, Plug, Stamp, UsersRound, Keyboard } from "lucide-react";
import { Brain } from "../ui/washedIcons";
import api from "../api";
import { DesktopOnlyPane, LOCKED_HINT_KEY } from "./DesktopOnly";
import { TOP_LAYER_ATTR } from "../utils/topLayer";
import { oneOf, readPref, writePref } from "../utils/prefs";
import ExportSettings from "./settings/ExportSettings";
import GeneralSettings from "./settings/GeneralSettings";
import AnnotationSettings from "./settings/AnnotationSettings";
import { settingsTabs } from "../../features/index.js";
import LibrarySettings from "./settings/LibrarySettings";
import IntegrationsSettings from "./settings/IntegrationsSettings";
import AboutSettings from "./settings/AboutSettings";
import ModelSettings from "./settings/ModelSettings";
import PeopleSettings from "./settings/PeopleSettings";
import WatermarkSettings from "./settings/WatermarkSettings";
import ShortcutsSettings from "./settings/ShortcutsSettings";
import { Button, Modal, cx } from "../ui";
import useUpdateState, { hasUpdate } from "../hooks/useUpdateState";

/* ─── SettingsOverlay ─────────────────────────────────────────
   Full-screen modal hosting all global Settings tabs. The same
   shell pattern as EditorOverlay / CollageOverlay — fixed
   backdrop, centered modal, ESC + backdrop click close. */

// `cap` marks tabs a bridge may declare desktop-only (api.can): the tab stays
// visible with a "Desktop" badge and its pane renders dimmed inside
// DesktopOnlyPane, advertising what the desktop app offers.
// The host's tabs; the feature modules add theirs (features/index.js
// `settingsTabs`, today AI Repaint), and TAB_ORDER puts them in order.
const CORE_TABS = [
  { id: "general", key: "general", icon: Languages },
  { id: "export", key: "export", icon: Download, cap: "fileSystem" },
  { id: "shortcuts", key: "shortcuts", icon: Keyboard },
  { id: "ai", key: "ai", icon: Brain, cap: "annotation" },
  { id: "models", key: "models", icon: Cpu, cap: "libraryManagement" },
  { id: "people", key: "people", icon: UsersRound, cap: "people" },
  { id: "watermark", key: "watermark", icon: Stamp },
  { id: "library", key: "library", icon: FolderOpen, cap: "libraryManagement" },
  { id: "integrations", key: "integrations", icon: Plug, cap: "integrations" },
  { id: "about", key: "about", icon: Info },
];

// Top to bottom. Every tab, core or feature, has its place here: a new
// feature adds its id, or Settings refuses to open.
const TAB_ORDER = ["general", "export", "shortcuts", "ai", "repaint", "models", "people", "watermark", "library", "integrations", "about"];

const tabById = new Map([...CORE_TABS, ...settingsTabs].map((entry) => [entry.id, entry]));
const unplacedTabs = [...tabById.keys()].filter((id) => !TAB_ORDER.includes(id));
if (unplacedTabs.length) throw new Error(`SettingsOverlay: no place for the ${unplacedTabs.join(", ")} tab — add it to TAB_ORDER`);

const TABS = TAB_ORDER.map((id) => tabById.get(id)).filter(Boolean);

export { TABS as SETTINGS_TABS };

// Settings opens on the tab it was left on (utils/prefs.js), unless the
// caller asks for one.
const TAB_PREF = "settings.tab";
const rememberedTab = () => readPref(TAB_PREF, "general", oneOf(TABS.map((entry) => entry.id)));

export default function SettingsOverlay({
  open,
  // The RAW sources group's { revision, onAdd, onRemove } (RawSourcesGroup.jsx).
  rawSources = null,
  initialTab = null,
  initialConnection,
  tagShortcuts,
  editors,
  onEditorsChange,
  onClose,
  theme,
  setTheme,
  info,
  summary,
  onSwitchCatalog,
}) {
  const [tab, setTab] = useState(() => initialTab || rememberedTab());
  const { t } = useTranslation("settings");
  const rootRef = useRef(null);
  // About carries a dot while a new version waits (electron/updater.js).
  const updateWaiting = hasUpdate(useUpdateState());

  useEffect(() => { if (open) setTab(initialTab || rememberedTab()); }, [open, initialTab]);

  // A layout effect: a key pressed in the same frame Settings appears (an e2e
  // sees "Appearance" and sends Escape; a busy renderer can leave passive
  // effects for later) must already find the focus moved. Settings is a
  // modal layer (ui/layers.js): Escape closes it alone, keys pressed in it
  // or aimed behind it reach no view below, and ⌘, (App's) closes it.
  useLayoutEffect(() => {
    if (open && !rootRef.current?.contains(document.activeElement)) rootRef.current?.focus({ preventScroll: true });
  }, [open]);

  function selectTab(id) {
    setTab(id);
    writePref(TAB_PREF, id);
  }

  if (!open) return null;

  return (
    <Modal
      ref={rootRef}
      tabIndex={-1}
      {...{ [TOP_LAYER_ATTR]: "true" }}
      data-settings-overlay=""
      z="settings"
      backdrop="app"
      rootClassName="outline-none"
      onClose={onClose}
      size="w-[880px] max-w-[95vw] h-[680px] max-h-[88vh]"
      className="flex flex-col"
    >
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-border px-5">
        <span className="text-[14px] font-semibold text-text">{t("title")}</span>
        <Button variant="icon" size="xs" className="text-muted2" onClick={onClose} title={t("close")}>
          <X className="h-4 w-4" />
        </Button>
      </div>

      <div className="flex min-h-0 flex-1">
        {/* aria-label distinguishes this tab list from the sidebar navigation
            (both are <nav>; "People" exists in each). */}
        <nav aria-label={t("title")} className="w-40 shrink-0 overflow-y-auto border-r border-border px-2 py-2">
          {TABS.map((entry) => {
            const Icon = entry.icon;
            const active = tab === entry.id;
            const locked = !api.can(entry.cap);
            return (
              <button
                key={entry.id}
                type="button"
                onClick={() => selectTab(entry.id)}
                title={locked ? t(LOCKED_HINT_KEY, { ns: "common" }) : undefined}
                className={cx(
                  "mb-0.5 flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[12px] transition-colors",
                  active ? "bg-accent/10 text-accent" : locked ? "text-muted2 hover:bg-hover" : "text-muted hover:bg-hover hover:text-text",
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate">{t(entry.labelKey ?? `tabs.${entry.key}`)}</span>
                {entry.id === "about" && updateWaiting && (
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" data-update-dot="" aria-hidden="true" />
                )}
              </button>
            );
          })}
        </nav>
        <div key={tab} className="min-h-0 flex-1 overflow-y-auto bg-chrome px-7 py-6">
          {(() => {
            const pane = (
              <>
                {tab === "general" && <GeneralSettings theme={theme} setTheme={setTheme} />}
                {tab === "export" && <ExportSettings />}
                {tab === "shortcuts" && <ShortcutsSettings key={info?.catalogPath} tagShortcuts={tagShortcuts} />}
                {tab === "ai" && <AnnotationSettings catalogPath={info?.catalogPath} initialConnection={initialConnection} onReturn={onClose} />}
                {settingsTabs.map(({ id, Pane }) => (tab === id ? <Pane key={id} /> : null))}
                {tab === "models" && <ModelSettings catalogPath={info?.catalogPath} onPeople={() => selectTab("people")} />}
                {tab === "people" && <PeopleSettings onModels={() => selectTab("models")} />}
                {tab === "watermark" && <WatermarkSettings />}
                {tab === "library" && (
                  <LibrarySettings onModels={() => selectTab("models")} info={info} summary={summary} onSwitchCatalog={onSwitchCatalog} onClose={onClose} rawSources={rawSources} />
                )}
                {tab === "integrations" && <IntegrationsSettings editors={editors} onEditorsChange={onEditorsChange} />}
                {tab === "about" && <AboutSettings />}
              </>
            );
            const entry = TABS.find((x) => x.id === tab);
            return api.can(entry?.cap) ? pane : <DesktopOnlyPane>{pane}</DesktopOnlyPane>;
          })()}
        </div>
      </div>
    </Modal>
  );
}
