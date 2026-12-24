// What the artboard's panel adds to the frame: photo info, a text, this camera's logo and my
// logos. The editor picks the spot and the colour of each.

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Type } from "lucide-react";
import MyLogosRow from "../MyLogosRow";
import CameraLogosBlock from "../CameraLogosBlock";

// What "Photo info" offers, as the token sources frame templates use.
const TOKEN_SOURCES = {
  camera_model: { content: "{camera_model}" },
  lens_model: { content: "{lens_model}" },
  exif: { exif: { fields: ["focal", "aperture", "shutter", "iso"], labeled: false } },
  date: { content: "{date}" },
  author: { content: "{author}" },
};

/**
 * @param {object} props
 *   onAddFrameInfo(key, tokenSource): photo info, false when there is nothing to show
 *   cameraLogo: this photo's camera logo (useFrameTool.cameraLogo), placed by
 *     onPlaceCameraLogo, or the brand given one of my logos by onChooseCameraLogo (null:
 *     its own back). Shown first among the logos.
 *   ready: there is a picture to place them on
 */
export default function AddToFrame({ onAddFrameInfo, onAddFrameText, onPlaceLogo, cameraLogo, onPlaceCameraLogo, onChooseCameraLogo, ready }) {
  const { t } = useTranslation("editor");
  // Photo info in the frame: a text layer that knows it is the camera model
  // (or the lens, the EXIF row, the date, the author), so a saved template
  // shows the right one on the next photo. Nothing to show → nothing added.
  const [tokenMissing, setTokenMissing] = useState(null);
  const addFrameInfo = async (key) => {
    const added = await onAddFrameInfo?.(key, TOKEN_SOURCES[key]);
    setTokenMissing(added === false ? key : null);
  };

  return (
    <fieldset disabled={!ready} className="min-w-0 disabled:pointer-events-none disabled:opacity-35">
      <div className="mb-1.5 text-[10px] text-muted2">{t("frame.info")}</div>
      <div className="flex flex-wrap gap-1" data-token-menu="true">
        {Object.keys(TOKEN_SOURCES).map((key) => (
          <button
            key={key}
            type="button"
            data-token={key}
            onClick={() => addFrameInfo(key)}
            className="rounded border border-border/60 bg-app px-2 py-0.5 text-[11px] text-muted transition-colors hover:border-border hover:text-text"
          >
            {t(`text.tokens.${key}`)}
          </button>
        ))}
        <button
          type="button"
          data-frame-text="true"
          onClick={() => onAddFrameText?.()}
          className="flex items-center gap-1 rounded border border-dashed border-border/70 px-2 py-0.5 text-[11px] text-muted transition-colors hover:border-border hover:text-text"
        >
          <Type className="h-3 w-3" />
          {t("frame.freeText")}
        </button>
      </div>
      {tokenMissing && (
        <div className="mt-1 text-[10.5px] text-muted2">
          {t(tokenMissing === "author" ? "text.tokens.noAuthor" : "text.tokens.missing")}
        </div>
      )}
      {cameraLogo && onChooseCameraLogo && (
        <div className="mt-3">
          <div className="mb-1.5 text-[10px] text-muted2">{t("frame.cameraLogos")}</div>
          <CameraLogosBlock cameraLogo={cameraLogo} onPlace={onPlaceCameraLogo} onChoose={onChooseCameraLogo} />
        </div>
      )}
      {onPlaceLogo && (
        <div className="mt-3">
          <div className="mb-1.5 text-[10px] text-muted2">{t("frame.customLogos")}</div>
          <MyLogosRow onPlace={onPlaceLogo} />
        </div>
      )}
    </fieldset>
  );
}
