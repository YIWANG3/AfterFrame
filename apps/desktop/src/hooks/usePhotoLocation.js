// Putting photos somewhere by hand (LocationDialog): the dialog's state, the
// writes, and the toast that takes one back. The location is the library's:
// the original files are never written.
import { useState } from "react";
import { useTranslation } from "react-i18next";
import api from "../api";
import { invalidateAnnotations } from "../components/annotation/annotationStore";
import { placeLabel } from "../utils/place";

export default function usePhotoLocation({ workspaceRef, pushToast }) {
  const { t, i18n } = useTranslation("nav");
  const [assetIds, setAssetIds] = useState(null); // the photos the dialog is open for

  function open(ids) {
    const list = [...new Set((ids || []).filter(Boolean))];
    if (list.length) setAssetIds(list);
  }

  // `undo`: what the write resolved to. A newer toast replaces this one, so an
  // undo never reaches past a later change.
  function changed(ids, { title, message, undo }) {
    invalidateAnnotations(); // a cleared AI guess is gone from its annotation too
    workspaceRef.current.locationsChanged(ids);
    void workspaceRef.current.reloadDetail();
    pushToast({
      key: "photo-location", title, message, ttl: 8000,
      actions: undo ? [{ label: t("setLocation.undo"), onClick: () => write(ids, () => api.undoAssetLocations(undo), () => ({ title: t("setLocation.undone") })) }] : undefined,
    });
  }

  async function write(ids, call, said) {
    try {
      const result = await call();
      setAssetIds(null);
      changed(ids, said(result));
    } catch (error) {
      pushToast({ key: "photo-location", title: t("setLocation.failed"), message: String(error?.message || error), tone: "error", ttl: 6000 });
    }
  }

  const place = (ids, target, { keepGps = false } = {}) => write(
    ids,
    () => api.setAssetLocations(ids, { placeId: target.place_id, lat: target.latitude, lng: target.longitude, keepGps }),
    ({ updated, kept, undo }) => ({
      undo,
      title: t("setLocation.done", { count: updated, place: placeLabel(target, i18n.language).name }),
      message: kept ? t("setLocation.kept", { count: kept }) : undefined,
    }),
  );

  const clear = (ids) => write(
    ids, () => api.clearAssetLocations(ids),
    ({ updated, undo }) => ({ undo, title: t("setLocation.cleared", { count: updated }) }),
  );

  return { assetIds, open, close: () => setAssetIds(null), place, clear };
}
