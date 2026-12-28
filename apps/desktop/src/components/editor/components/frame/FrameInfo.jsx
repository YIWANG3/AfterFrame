// What the frame says of the photo, in the frame's panel: a row for each text and logo there is
// in it, its words typed over in place, a cross to take it away, and under them what is not in it
// yet, each a button that adds it. One deleted of the template comes back as the template has
// it. The editor picks the spot and the colour of what is new. The camera's logos are first and
// always there, all of them side by side, the one in the frame marked. How a text looks is its
// own panel's, which its name here, a click on it on the canvas and its row in the layers lead to.

import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Plus, X } from "lucide-react";
import api from "../../../../api";
import { TextArea, TextInput } from "../../../../ui";
import { TOKEN_SOURCES } from "../../doc/frameInfo";
import RestoreDot from "../../text/RestoreDot";
import CameraLogosBlock from "../CameraLogosBlock";
import MyLogosRow from "../MyLogosRow";
import LogoColors from "./LogoColors";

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
 *   cameraLogo: this photo's camera logos (useFrameTool.cameraLogo), or null; markOf(row): which
 *     of them a row's is; onPlaceCameraLogo(mark, { id, gone }) makes the row's that one, or the
 *     deleted element of that key, or with neither puts one in; onChooseCameraLogo gives the
 *     brand one of my logos (null: its own back)
 *   colorOf(id): a logo's colour (state/useLogoColor.js), null where it has only its own;
 *     onColor(id, color): that one chosen for it, null: by itself
 *   onPlaceLogo(logo): one of my logos put in
 *   isReady: there is a picture to place them on
 */
export default function FrameInfo({
  rows, removed, onText, onOpen, onRemove, changedOf, onRestoreWords, onRestoreRemoved,
  onAddInfo, onAddText, cameraLogo = null, markOf, onPlaceCameraLogo, onChooseCameraLogo,
  colorOf = () => null, onColor, onPlaceLogo, isReady,
}) {
  const { t } = useTranslation("editor");
  const [missing, setMissing] = useState(null); // the token the photo has nothing of
  const [showsMine, setShowsMine] = useState(false); // my logos, to pick one of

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

  // A text that has had two lines keeps the field of two while the panel is open: another field
  // in its place would lose the keys' focus in the middle of the typing.
  const longRef = useRef(new Set());
  const isLong = ({ id, text }) => {
    if (text.includes("\n")) longRef.current.add(id);
    return longRef.current.has(id);
  };

  const nameOf = ({ kind, token, isMine }) => {
    if (kind === "logo") return t(isMine ? "layers.names.logo" : "frame.cameraLogos");
    return token ? t(`text.tokens.${token}`) : t("frame.freeText");
  };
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
  const isCameras = ({ kind, isMine }) => kind === "logo" && !isMine;
  const logoRows = cameraLogo ? rows.filter(isCameras) : [];
  const goneLogo = logoRows.length ? null : removed.find(({ isLogo }) => isLogo);
  const cross = (row, name) => (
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
  );
  const colorLine = (row) => {
    const value = colorOf(row.id);
    return value && (
      <div className="flex h-6 items-center gap-1.5">
        <span className="w-[48px] flex-none text-[10px] text-muted2">{t("text.color")}</span>
        <LogoColors value={value} onPick={(color) => onColor(row.id, color)} />
      </div>
    );
  };
  const logosName = t("frame.cameraLogos");
  const logoLine = (row) => (
    <div key={row?.id ?? "none"} className="flex flex-col gap-1" data-frame-info-row={row?.id} data-camera-logo-row="true">
      <div className="flex items-start gap-1.5">
        {row
          ? <button type="button" title={t("frame.style", { name: logosName })} onClick={() => onOpen(row.id)} className={`${NAME} h-8`}>{logosName}</button>
          : <span className="flex h-8 w-[48px] flex-none items-center truncate text-[10px] text-muted2">{logosName}</span>}
        <CameraLogosBlock
          cameraLogo={cameraLogo}
          current={row ? markOf(row) : null}
          onPick={(mark) => onPlaceCameraLogo(mark, row ? { id: row.id } : { gone: goneLogo?.key })}
          onChoose={onChooseCameraLogo}
        />
        <span className="flex h-8 w-4 flex-none items-center">{row && cross(row, logosName)}</span>
      </div>
      {row && colorLine(row)}
    </div>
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
      {(rows.length > 0 || cameraLogo) && (
        <div ref={listRef} className="mb-2 flex flex-col gap-1.5" data-frame-info="true">
          {cameraLogo && (logoRows.length ? logoRows : [null]).map(logoLine)}
          {rows.filter((row) => !logoRows.includes(row)).map((row) => {
            const name = nameOf(row);
            const Field = isLong(row) ? TextArea : TextInput;
            return (
              <div key={row.id} className="flex flex-col gap-1" data-frame-info-row={row.id} data-token-row={row.token ?? undefined}>
                <div className="flex items-center gap-1.5">
                  <button type="button" title={t("frame.style", { name })} onClick={() => onOpen(row.id)} className={NAME}>{name}</button>
                  {row.kind === "text" ? (
                    <Field
                      {...(Field === TextArea ? { rows: 2 } : null)}
                      className="min-w-0 flex-1"
                      aria-label={name}
                      value={row.text}
                      onChange={(text) => onText(row.id, text)}
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => onOpen(row.id)}
                      className="h-6 min-w-0 flex-1 truncate rounded-[6px] bg-[var(--fill-2)] px-2 text-left text-[11px] text-muted transition-colors hover:bg-[var(--fill-3)] hover:text-text"
                    >
                      {t(row.isMine ? "frame.customLogos" : "layers.names.logo")}
                    </button>
                  )}
                  {changedOf(row.id) && <span className="flex w-3 flex-none"><RestoreDot group="words" field={name} isShown onRestore={() => onRestoreWords(row.id)} /></span>}
                  {cross(row, name)}
                </div>
                {row.kind === "logo" && colorLine(row)}
              </div>
            );
          })}
        </div>
      )}
      <div className="flex flex-wrap gap-1" data-token-menu="true">
        {Object.keys(TOKEN_SOURCES).map(tokenChip)}
        {/* A text of the template that says nothing of the photo, by its words; and a camera's
            logo beside one that is there (with none there, those above put it back). */}
        {removed.filter(({ token, isLogo }) => !token && (!isLogo || logoRows.length > 0)).map(({ key, label }) => (
          chip(`gone-${key}`, label, () => onRestoreRemoved(key), { "data-frame-removed": key })
        ))}
        {chip("text", t("frame.freeText"), () => {
          hadRef.current = new Set(rows.map(({ id }) => id));
          onAddText();
        }, { "data-frame-text": "true" })}
        {canUpload && chip("mine", t("frame.myLogo"), () => setShowsMine((was) => !was), { "aria-expanded": showsMine, "data-frame-my-logos": "true" })}
      </div>
      {missing && (
        <div className="mt-1.5 text-[10.5px] text-muted2" role="status">
          {t(missing === "author" ? "text.tokens.noAuthor" : "text.tokens.missing")}
        </div>
      )}
      {showsMine && <div className="mt-2"><MyLogosRow onPlace={onPlaceLogo} /></div>}
    </fieldset>
  );
}
