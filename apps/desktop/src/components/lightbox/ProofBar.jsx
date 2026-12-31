// The soft proof's controls, at the bottom of the lightbox: the paper, what of
// it is shown, and the way out. They go once the pointer has rested, as the
// photo is what is looked at, and stay while the pointer or the keys are on them.

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronUp, X } from "lucide-react";
import { shortcutLabel } from "../../shortcuts/store";
import { cx } from "../../ui";
import ProofPaperMenu from "./ProofPaperMenu";

const RESTS_AFTER_MS = 2500;

const BUTTON = "flex h-8 items-center rounded-full px-3 text-[12px] text-white/85 transition-colors hover:bg-white/15 hover:text-white aria-pressed:bg-white/20 aria-pressed:text-white";

// A click that put the menu away does nothing else: on the paper around the
// photo it would close the lightbox.
function swallowClick(isOwn) {
  const swallow = (event) => { if (!isOwn(event.target)) event.stopPropagation(); };
  window.addEventListener("click", swallow, { capture: true, once: true });
  window.addEventListener("pointerup", () => setTimeout(() => window.removeEventListener("click", swallow, true)), { capture: true, once: true });
}

export default function ProofBar({ proof, onExit }) {
  const { t } = useTranslation("nav");
  const barRef = useRef(null);
  const paperRef = useRef(null);
  const [isResting, setResting] = useState(false);
  const [isOver, setOver] = useState(false);
  const [hasKeys, setHasKeys] = useState(false);
  const [isMenuOpen, setMenuOpen] = useState(false);
  const { choice, canWarn, notice } = proof;
  const hidden = isResting && !isOver && !hasKeys && !isMenuOpen && !notice;

  useEffect(() => {
    let timer = 0;
    const moved = () => {
      clearTimeout(timer);
      setResting(false);
      timer = setTimeout(() => setResting(true), RESTS_AFTER_MS);
    };
    moved();
    window.addEventListener("pointermove", moved);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pointermove", moved);
    };
  }, []);

  const closeMenu = (event) => {
    if (event?.type === "pointerdown") swallowClick((target) => barRef.current?.contains(target));
    setMenuOpen(false);
  };
  const paperName = choice.profile ? choice.profile.name : t(`lightbox.proofing.${choice.paper}`);

  return (
    <div
      className="pointer-events-none absolute inset-x-6 bottom-8 z-20 flex flex-col items-center gap-2"
      onClick={(event) => event.stopPropagation()}
    >
      {notice ? (
        <div role="status" data-proof-notice={notice.key} className="max-w-full rounded-full bg-[rgb(28_28_31/.96)] px-3 py-1.5 text-[12px] text-white">
          {t(`lightbox.proofing.${notice.key}`, { name: notice.name })}
        </div>
      ) : null}
      <div
        ref={barRef}
        role="toolbar"
        aria-label={t("lightbox.proof")}
        data-proof-bar={hidden ? "hidden" : "shown"}
        onPointerEnter={() => setOver(true)}
        onPointerLeave={() => setOver(false)}
        onFocus={(event) => { setHasKeys(event.target.matches(":focus-visible")); }}
        onBlur={() => setHasKeys(false)}
        className={cx(
          "theme-dark flex max-w-full items-center gap-0.5 rounded-full bg-[rgb(28_28_31/.96)] p-1 shadow-menu transition-opacity duration-200",
          hidden ? "opacity-0" : "pointer-events-auto",
        )}
      >
        <button
          ref={paperRef}
          type="button"
          data-proof-paper={choice.paper}
          aria-haspopup="menu"
          aria-expanded={isMenuOpen}
          aria-label={`${t("lightbox.proofing.paper")}: ${paperName}`}
          title={paperName}
          onClick={() => setMenuOpen((open) => !open)}
          className={cx(BUTTON, "min-w-0 gap-1.5")}
        >
          <span className="max-w-[260px] truncate">{paperName}</span>
          <ChevronUp className="h-3 w-3 shrink-0 text-white/55" />
        </button>
        <span className="mx-1 h-4 w-px shrink-0 bg-white/20" />
        {choice.profile ? (
          <button type="button" data-proof-ink aria-pressed={choice.ink} onClick={proof.toggleInk} className={cx(BUTTON, "shrink-0")}>
            {t("lightbox.proofing.simulate")}
          </button>
        ) : null}
        <button
          type="button"
          data-proof-warning
          aria-pressed={choice.warn}
          aria-disabled={!canWarn || undefined}
          title={canWarn ? shortcutLabel("lightbox.gamut") : t("lightbox.proofing.needsProfile")}
          onClick={canWarn ? proof.toggleWarning : undefined}
          className={cx(BUTTON, "shrink-0", !canWarn && "cursor-default opacity-40 hover:bg-transparent")}
        >
          {t("lightbox.proofing.gamut")}
        </button>
        <button
          type="button"
          data-proof-exit
          aria-label={t("lightbox.proofing.exit")}
          title={`${t("lightbox.proofing.exit")} ${shortcutLabel("lightbox.proof")}`.trim()}
          onClick={onExit}
          className={cx(BUTTON, "w-8 shrink-0 justify-center !px-0")}
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      {isMenuOpen ? <ProofPaperMenu anchor={paperRef.current} proof={proof} onClose={closeMenu} /> : null}
    </div>
  );
}
