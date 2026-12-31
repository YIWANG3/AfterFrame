// The papers a soft proof can be on. Over its button in the proof's bar, in the
// body; a layer while it is there (useDismiss), and goes by the keys as the
// editor's menus do (docs/focus-design.md, rule 1).

import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Check } from "lucide-react";
import { pressedByKeys } from "../../ui/layers";
import useDismiss from "../../ui/useDismiss";
import { Z } from "../../ui/zIndex";
import { INTENTS, PRESET_PAPERS } from "./useProof";

const MARGIN = 8;
const GAP = 8;

const itemsOf = (menu) => (menu ? [...menu.querySelectorAll("[data-proof-item]")] : []);

function Item({ isOn, label, onPick, ...props }) {
  return (
    <button
      type="button"
      role={isOn === undefined ? "menuitem" : "menuitemradio"}
      aria-checked={isOn}
      title={label}
      onClick={onPick}
      className="flex w-full items-center gap-2 rounded-md py-1.5 pl-2 pr-3 text-left text-[12px] text-muted transition-colors hover:bg-hover hover:text-text aria-checked:text-text"
      {...props}
    >
      <Check className={`h-3 w-3 shrink-0 ${isOn ? "" : "invisible"}`} />
      <span className="min-w-0 truncate">{label}</span>
    </button>
  );
}

const Heading = ({ children }) => (
  <div className="mt-1 border-t border-border/60 px-2 pb-1 pt-2 text-[11px] text-muted2">{children}</div>
);

export default function ProofPaperMenu({ anchor, proof, onClose }) {
  const { t } = useTranslation("nav");
  const menuRef = useRef(null);
  const anchorRef = useRef(anchor);
  const keysRef = useRef(null);
  keysRef.current ??= pressedByKeys(anchor);
  useDismiss([menuRef, anchorRef], onClose);
  const { choice, profiles } = proof;
  const canImport = Boolean(proof.importProfile);
  const pick = (action) => () => { onClose(); action(); };

  const findProfiles = useEffectEvent(proof.findProfiles);
  useEffect(() => { void findProfiles(); }, []);

  // Over the button, its left edge on the button's, kept inside the window.
  const [at, setAt] = useState(null);
  useLayoutEffect(() => {
    const button = anchor.getBoundingClientRect();
    const { width } = menuRef.current.getBoundingClientRect();
    setAt({
      left: Math.min(Math.max(MARGIN, button.left), window.innerWidth - width - MARGIN),
      bottom: window.innerHeight - button.top + GAP,
      maxHeight: button.top - GAP - MARGIN,
    });
  }, [anchor]);

  // Opened from the keys, the paper that is on has the focus; taken down, the
  // button has it again where nothing else took it.
  const isShown = at !== null;
  useLayoutEffect(() => {
    if (!isShown) return;
    const items = itemsOf(menuRef.current);
    const on = items.find((item) => item.getAttribute("aria-checked") === "true");
    if (keysRef.current) (on || items[0])?.focus();
  }, [isShown]);
  useLayoutEffect(() => () => {
    if (!keysRef.current || !anchor.isConnected) return;
    const focused = document.activeElement;
    if (!focused || focused === document.body || focused.closest("[data-proof-menu]")) anchor.focus();
  }, [anchor]);

  const onKeyDown = (event) => {
    const items = itemsOf(menuRef.current);
    const now = items.indexOf(document.activeElement);
    const to = { ArrowDown: now + 1, ArrowUp: now < 0 ? items.length - 1 : now - 1, Home: 0, End: items.length - 1 }[event.key];
    if (event.key === "Tab") {
      event.preventDefault();
      keysRef.current = true;
      onClose();
    } else if (to !== undefined) {
      event.preventDefault();
      items[(to + items.length) % items.length].focus();
    }
  };

  // The one that is on is there at once, before the others have been found.
  const listed = profiles || (choice.profile ? [choice.profile] : []);

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={t("lightbox.proofing.paper")}
      data-proof-menu="true"
      onKeyDown={onKeyDown}
      className="theme-dark fixed w-[260px] overflow-y-auto overscroll-contain rounded-lg border border-border/60 bg-chrome p-1 shadow-menu"
      style={{ ...(at || { left: 0, bottom: 0 }), zIndex: Z.popover, visibility: at ? "visible" : "hidden" }}
    >
      <Item data-proof-item="none" isOn={choice.paper === "none"} label={t("lightbox.proofing.none")} onPick={pick(() => proof.choosePaper("none"))} />
      <Heading>{t("lightbox.proofing.presets")}</Heading>
      {PRESET_PAPERS.map((name) => (
        <Item key={name} data-proof-item={name} isOn={choice.paper === name} label={t(`lightbox.proofing.${name}`)} onPick={pick(() => proof.choosePaper(name))} />
      ))}
      {canImport ? (
        <>
          <Heading>{t("lightbox.proofing.profiles")}</Heading>
          {listed.map((profile) => (
            <Item key={profile.id} data-proof-item="profile" isOn={choice.profile?.id === profile.id} label={profile.name} onPick={pick(() => proof.chooseProfile(profile))} />
          ))}
          {profiles ? null : <div role="status" className="py-1.5 pl-7 text-[12px] text-muted2">{t("lightbox.proofing.finding")}</div>}
          <Item data-proof-item="import" label={t("lightbox.proofing.import")} onPick={pick(proof.importProfile)} />
        </>
      ) : null}
      {choice.profile ? (
        <>
          <Heading>{t("lightbox.proofing.intent")}</Heading>
          {INTENTS.map((intent) => (
            <Item key={intent} data-proof-item={intent} isOn={choice.intent === intent} label={t(`lightbox.proofing.${intent}`)} onPick={pick(() => proof.chooseIntent(intent))} />
          ))}
        </>
      ) : null}
    </div>,
    document.body,
  );
}
