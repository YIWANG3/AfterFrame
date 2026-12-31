// The soft proof's choices (docs/soft-proof-design.md): which paper, how a
// printer's profile is used, whether what it can't print is marked. They are
// remembered, and are the lightbox's whatever photo it shows. What comes of
// them is a look (shared/proof.mjs), which the layers draw the photo with.

import { useEffect, useMemo, useState } from "react";
import api from "../../api";
import { usePref } from "../../hooks/usePref";
import { isBinding, matchShortcut } from "../../shortcuts/store";
import { ownsKeys } from "../../ui/layers";
import { bool, fields, oneOf, text } from "../../utils/prefs";
import { shouldIgnoreKey } from "../editor/keys";
import { PRESETS, paperWhite, presetTable } from "../../../shared/proof.mjs";

export const PRESET_PAPERS = Object.keys(PRESETS);
export const INTENTS = ["relative", "perceptual"];
const PROFILE = "profile";
const DEFAULTS = { paper: "glossy", profile: null, intent: "relative", ink: true, warn: false };
const CHECK = fields({
  paper: oneOf(["none", PROFILE, ...PRESET_PAPERS]),
  profile: fields({ id: text(64), name: text(200) }),
  intent: oneOf(INTENTS),
  ink: bool,
  warn: bool,
});
const NOTICE_MS = 6000;

// Tables of profiles, by what was asked. An id is its profile's content, so
// what it answers doesn't change.
const KEPT = 12;
const tables = new Map();
function profileTable(id, intent, ink) {
  const key = `${id}:${intent}:${ink}`;
  if (!tables.has(key)) {
    const asked = Promise.resolve(api.proofTable({ id, intent, paper: ink })).then((answer) => {
      if (answer.problem) tables.delete(key);
      return answer;
    }, () => { tables.delete(key); return { problem: "unreadable" }; });
    tables.set(key, asked);
    if (tables.size > KEPT) tables.delete(tables.keys().next().value);
  }
  return tables.get(key);
}

export default function useProof({ active, monochrome, layer }) {
  const [stored, setStored] = usePref("lightbox.proof", {}, CHECK);
  const { paper: named, profile, intent, ink, warn } = { ...DEFAULTS, ...stored };
  // Where profiles can't be read (the web build), or with none to go by.
  const paper = named === PROFILE && (!profile?.id || !api.has("proofTable")) ? DEFAULTS.paper : named;
  const isProfile = paper === PROFILE;
  const [answer, setAnswer] = useState(null);     // the last profile's { size, table }
  const [profiles, setProfiles] = useState(null); // null: not looked for yet
  const [isHeld, setHeld] = useState(false);
  const [notice, setNotice] = useState(null);     // { key, name }

  const choose = (change) => {
    setNotice(null);
    setStored((now) => ({ ...now, ...change }));
  };

  const id = isProfile ? profile.id : null;
  const name = profile?.name;
  useEffect(() => {
    if (!active || !id) return undefined;
    let alive = true;
    void profileTable(id, intent, ink).then((given) => {
      if (!alive) return;
      if (!given.problem) { setAnswer(given); return; }
      setStored((now) => ({ ...now, paper: DEFAULTS.paper }));
      setNotice({ key: given.problem === "missing" ? "gone" : "broken", name });
    });
    return () => { alive = false; };
  }, [active, id, name, intent, ink, setStored]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  // The last profile's until the one asked for has come.
  let table = null;
  if (active && isProfile) table = answer;
  else if (active && paper !== "none") table = presetTable(paper);
  const canWarn = isProfile;
  const warns = warn && canWarn;
  const look = useMemo(
    () => table && { size: table.size, table: table.table, warn: warns, gray: monochrome, original: isHeld },
    [table, warns, monochrome, isHeld],
  );
  const white = table ? `color(display-p3 ${paperWhite(table).map((v) => v.toFixed(4)).join(" ")})` : undefined;

  useEffect(() => {
    if (!active) return undefined;
    const down = (event) => {
      if (event.defaultPrevented || !ownsKeys(layer) || shouldIgnoreKey(event)) return;
      if (isBinding(event, "Backslash")) {
        event.preventDefault();
        setHeld(true);
      } else if (canWarn && !event.repeat && matchShortcut(event, ["lightbox"])?.id === "lightbox.gamut") {
        event.preventDefault();
        setStored((now) => ({ ...now, warn: !now.warn }));
      }
    };
    const up = (event) => { if (event.code === "Backslash") setHeld(false); };
    const letGo = () => setHeld(false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", letGo);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", letGo);
      setHeld(false);
    };
  }, [active, canWarn, layer, setStored]);

  // Asked for as the menu opens, not before: drivers bring hundreds of files.
  async function findProfiles() {
    if (!api.has("listProofProfiles")) return;
    setProfiles(await Promise.resolve(api.listProofProfiles()).catch(() => []));
  }

  async function importProfile() {
    const added = await Promise.resolve(api.importProofProfile()).catch(() => ({ problem: "unreadable" }));
    if (!added) return;
    if (added.problem) setNotice({ key: added.problem === "missing" ? "unreadable" : added.problem });
    else choose({ paper: PROFILE, profile: { id: added.id, name: added.name } });
  }

  return {
    look, white, notice, profiles, findProfiles, canWarn,
    choice: { paper, profile: isProfile ? profile : null, intent, ink, warn: warns },
    choosePaper: (next) => choose({ paper: next }),
    chooseProfile: ({ id: nextId, name: nextName }) => choose({ paper: PROFILE, profile: { id: nextId, name: nextName } }),
    chooseIntent: (next) => choose({ intent: next }),
    toggleInk: () => choose({ ink: !ink }),
    toggleWarning: () => choose({ warn: !warn }),
    importProfile: api.has("importProofProfile") ? importProfile : null,
  };
}
