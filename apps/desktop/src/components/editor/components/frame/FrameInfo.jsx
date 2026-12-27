// What the frame says of the photo, in the frame's panel: a row for each text and logo there is
// in it, its words typed over in place, a cross to take it away, and under them what is not in it
// yet, each a button that adds it. One deleted of the template comes back as the template has
// it. The editor picks the spot and the colour of what is new. The camera's logos are chosen from
// under the row of the one there is, or under the buttons, as the user's own are. How a text looks is its own panel's, which its name
// here, a click on it on the canvas and its row in the layers lead to.

import { Fragment, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, Plus, X } from "lucide-react";
import api from "../../../../api";
import { TextArea, TextInput } from "../../../../ui";
import { TOKEN_SOURCES } from "../../doc/frameInfo";
import RestoreDot from "../../text/RestoreDot";
import CameraLogosBlock from "../CameraLogosBlock";
import MyLogosRow from "../MyLogosRow";

const CHIP = "flex h-6 items-center gap-1 rounded-md bg-[var(--fill)] pl-1.5 pr-2 text-[11px] transition-colors hover:bg-[var(--fill-2)] hover:text-text";
const NAME = "w-[48px] flex-none truncate rounded text-left text-[10px] text-muted2 transition-colors hover:text-text";

/**
 * @param {object} props
 *   rows: what is in the frame (doc/frameInfo.js frameInfoOf); removed: what was deleted of the
 *     template (withKinds')
 *   onText(id, text): a row's words, as they are typed; onOpen(id): its own panel; onRemove(id)
 *   changedOf(id): whether the words of one of the template's are typed over; onRestoreWords(id)
 *   onRestoreRemoved(key)
 *   onAddInfo(token, bind): false where the photo has nothing of it to say; onAddText()
 *   cameraLogo: this photo's camera logo (useFrameTool.cameraLogo), or null; onPlaceCameraLogo
 *     puts it in, onChooseCameraLogo gives the brand one of my logos (null: its own back)
 *   onPlaceLogo(logo): one of my logos put in
 *   isReady: there is a picture to place them on
 */
export default function FrameInfo({
  rows, removed, onText, onOpen, onRemove, changedOf, onRestoreWords, onRestoreRemoved,
  onAddInfo, onAddText, cameraLogo = null, onPlaceCameraLogo, onChooseCameraLogo, onPlaceLogo, isReady,
}) {
  const { t } = useTranslation("editor");
  const [missing, setMissing] = useState(null); // the token the photo has nothing of
  const [picking, setPicking] = useState(null); // "camera" | "mine" | null: the logos shown
  const toggle = (which) => setPicking((now) => (now === which ? null : which));

  // A text just added is typed in at once: its field, once its row is there.
  const listRef = useRef(null);
  const hadRef = useRef(null); // the ids there were, as one was asked for
  useLayoutEffect(() => {
    const added = hadRef.current && rows.find(({ id }) => !hadRef.current.has(id));
    if (!added) return;
    hadRef.current = null;
    const field = listRef.current?.querySelector(`[data-frame-info-row="${CSS.escape(added.id)}"] :is(input, textarea)`);
    field?.focus();
    field?.select();
  }, [rows]);

  const nameOf = ({ kind, token, isMine }) => {
    if (kind === "logo") return t(isMine ? "layers.names.logo" : "frame.cameraLogos");
    return token ? t(`text.tokens.${token}`) : t("frame.freeText");
  };
  // Which logo of the camera's it is, is chosen under the first of them.
  const isChosen = (row) => row.id === logoRow && !!cameraLogo;
  const present = new Set(rows.map(({ token }) => token));
  const removedOf = (token) => removed.find((element) => element.token === token);
  const addToken = async (token) => {
    const gone = removedOf(token);
    if (gone) {
      setMissing(null);
      onRestoreRemoved(gone.key);
      return;
    }
    const added = await onAddInfo(token, TOKEN_SOURCES[token]);
    setMissing(added === false ? token : null);
  };
  const canUpload = api.has("importPersonalLogo");
  const logoRow = rows.find(({ kind, isMine }) => kind === "logo" && !isMine)?.id ?? null; // the camera's
  const goneLogo = logoRow ? null : removed.find(({ isLogo }) => isLogo);
  const cameraLogos = picking === "camera" && cameraLogo && !goneLogo && (
    <CameraLogosBlock cameraLogo={cameraLogo} onPlace={onPlaceCameraLogo} onChoose={onChooseCameraLogo} />
  );

  const chip = (key, label, onClick, more = {}) => (
    <button key={key} type="button" onClick={onClick} className={`${CHIP} ${more["aria-expanded"] ? "bg-[var(--fill-3)] text-text" : "text-muted"}`} {...more}>
      <Plus className="h-2.5 w-2.5 flex-none opacity-70" strokeWidth={2.5} />
      <span className="max-w-[160px] truncate">{label}</span>
    </button>
  );
  const tokenChip = (token) => !present.has(token) && chip(token, t(`text.tokens.${token}`), () => void addToken(token), { "data-token": token });

  return (
    <fieldset disabled={!isReady} className="min-w-0 disabled:pointer-events-none disabled:opacity-35">
      {rows.length > 0 && (
        <div ref={listRef} className="mb-2 flex flex-col gap-1.5" data-frame-info="true">
          {rows.map((row) => {
            const name = nameOf(row);
            const Field = row.text.includes("\n") ? TextArea : TextInput;
            return (
              <Fragment key={row.id}>
                <div className="flex items-center gap-1.5" data-frame-info-row={row.id} data-token-row={row.token ?? undefined}>
                  <button type="button" title={t("frame.style", { name })} onClick={() => onOpen(row.id)} className={NAME}>{name}</button>
                  {row.kind === "text" ? (
                    <Field
                      {...(row.text.includes("\n") ? { rows: 2 } : null)}
                      className="min-w-0 flex-1"
                      aria-label={name}
                      value={row.text}
                      onChange={(text) => onText(row.id, text)}
                    />
                  ) : (
                    <button
                      type="button"
                      aria-expanded={isChosen(row) ? picking === "camera" : undefined}
                      onClick={() => (isChosen(row) ? toggle("camera") : onOpen(row.id))}
                      className="flex h-6 min-w-0 flex-1 items-center gap-1 rounded-[6px] bg-[var(--fill-2)] pl-2 pr-1.5 text-left text-[11px] text-muted transition-colors hover:bg-[var(--fill-3)] hover:text-text"
                    >
                      <span className="min-w-0 flex-1 truncate">{row.isMine ? t("frame.customLogos") : cameraLogo?.brandName ?? t("layers.names.logo")}</span>
                      {isChosen(row) && <ChevronDown className={`h-3 w-3 flex-none transition-transform ${picking === "camera" ? "rotate-180" : ""}`} />}
                    </button>
                  )}
                  {changedOf(row.id) && <span className="flex w-3 flex-none"><RestoreDot group="words" field={name} isShown onRestore={() => onRestoreWords(row.id)} /></span>}
                  <button
                    type="button"
                    data-frame-info-remove={row.id}
                    title={t("frame.remove", { name })}
                    aria-label={t("frame.remove", { name })}
                    onClick={() => onRemove(row.id)}
                    className="-mr-1 flex h-5 w-5 flex-none items-center justify-center rounded text-muted2 transition-colors hover:bg-hover hover:text-text"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
                {row.id === logoRow && cameraLogos}
              </Fragment>
            );
          })}
        </div>
      )}
      <div className="flex flex-wrap gap-1" data-token-menu="true">
        {goneLogo
          ? chip("camera", t("frame.cameraLogos"), () => onRestoreRemoved(goneLogo.key), { "data-frame-removed": goneLogo.key })
          : !logoRow && cameraLogo && chip("camera", t("frame.cameraLogos"), () => toggle("camera"), { "aria-expanded": picking === "camera", "data-frame-camera-logos": "true" })}
        {Object.keys(TOKEN_SOURCES).map(tokenChip)}
        {/* A text of the template that says nothing of the photo, by its words. */}
        {removed.filter(({ token, isLogo }) => !token && !isLogo).map(({ key, label }) => (
          chip(`gone-${key}`, label, () => onRestoreRemoved(key), { "data-frame-removed": key })
        ))}
        {chip("text", t("frame.freeText"), () => {
          hadRef.current = new Set(rows.map(({ id }) => id));
          onAddText();
        }, { "data-frame-text": "true" })}
        {canUpload && chip("mine", t("frame.myLogo"), () => toggle("mine"), { "aria-expanded": picking === "mine", "data-frame-my-logos": "true" })}
      </div>
      {missing && (
        <div className="mt-1.5 text-[10.5px] text-muted2" role="status">
          {t(missing === "author" ? "text.tokens.noAuthor" : "text.tokens.missing")}
        </div>
      )}
      {!logoRow && cameraLogos && <div className="mt-2">{cameraLogos}</div>}
      {picking === "mine" && <div className="mt-2"><MyLogosRow onPlace={onPlaceLogo} /></div>}
    </fieldset>
  );
}
