import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import api from "../api";
import { familyOf, kindOf } from "../../shared/formats.mjs";

// Don't turn animations or multi-page originals into a still frame.
// Only inspect a potential sequence when the command is actually present.
// The main process rechecks the original at the time of the copy.
export function useSmallImageAvailable(item, enabled) {
  const source = enabled && item?.exists_on_disk !== false ? item?.image_path : null;
  const kind = source && kindOf(source);
  const probe = kind === "image" && familyOf(source) !== "jpeg" ? source : null;
  const [still, setStill] = useState(null);
  useEffect(() => {
    if (!probe) return;
    let active = true;
    api.inspectPhotoExport([probe]).then(([info]) => {
      if (active) setStill(info.problem === "multiple" ? null : probe);
    }).catch(() => {
      // A read error gets an explanation if the user tries the command.
      if (active) setStill(probe);
    });
    return () => { active = false; };
  }, [probe]);
  return probe ? still === probe : kind === "image" || kind === "raw";
}

export function useCopySmallImage(catalog, pushToast, dismissToast) {
  const { t } = useTranslation("app");
  const pending = useRef(null);
  const cancel = useCallback(() => {
    const request = pending.current;
    if (!request) return;
    pending.current = null;
    clearTimeout(request.timer);
    if (request.toast) dismissToast(request.toast);
    void api.cancelSmallImage(request.id).catch(() => {});
  }, [dismissToast]);

  useEffect(() => {
    // A normal text copy/cut wins too. Never intercept the command or
    // watch the system clipboard.
    document.addEventListener("copy", cancel, true);
    document.addEventListener("cut", cancel, true);
    return () => {
      document.removeEventListener("copy", cancel, true);
      document.removeEventListener("cut", cancel, true);
      cancel();
    };
  }, [cancel, catalog]);

  const copy = useCallback(async (item) => {
    cancel();
    const key = "copy-small-image";
    const request = { id: crypto.randomUUID() };
    pending.current = request;
    request.timer = setTimeout(() => {
      request.toast = pushToast({
        key, title: t("exportPhotos.copySmall.preparing"), ttl: 0,
        actions: [{ label: t("actions.cancel", { ns: "common" }), onClick: cancel }],
      });
    }, 350);
    const result = await api.copySmallImage({ catalog, id: request.id, source: item.image_path })
      .catch(() => ({ problem: "clipboard" }));
    clearTimeout(request.timer);
    if (pending.current !== request) return;
    pending.current = null;
    if (request.toast) dismissToast(request.toast);
    if (result.problem === "cancelled") return;
    if (result.problem) {
      const explain = ["unavailable", "missing", "decode", "multiple", "changed", "unverified"].includes(result.problem);
      pushToast({
        key, tone: "error", title: t("exportPhotos.copySmall.failed"),
        message: explain ? t("exportPhotos." + result.problem) : undefined,
      });
    } else {
      pushToast({ key, title: t("exportPhotos.copySmall.copied", result), ttl: 3500 });
    }
  }, [cancel, catalog, dismissToast, pushToast, t]);

  return catalog && api.has("copySmallImage") ? copy : undefined;
}
