import { Suspense, lazy, useRef } from "react";
import { useTranslation } from "react-i18next";
import useMapPoints from "./useMapPoints";
import { onlineProvider } from "./onlineBase";
import api from "../../api";
import { usePref } from "../../hooks/usePref";
import { bool } from "../../utils/prefs";

// PhotoMap (and with it maplibre-gl + the 22 MB base-map data) loads on the
// first expand only; afterwards the component stays mounted so collapsing and
// re-opening the drawer is instant and keeps the camera position.
const PhotoMap = lazy(() => import("./PhotoMap.jsx"));

export default function MapDrawer({
  expanded,
  status,
  collectionId,
  includeDescendants = true,
  search,
  filters,
  base,
  catalogKey,
  refreshToken,
  onViewportChange,
  onSelectAsset,
  flyTo,
  fitBounds,
}) {
  const { t, i18n } = useTranslation("nav");
  const [satellite, setSatellite] = usePref("map.satellite", false, bool);
  // Once opened, stay mounted: tearing down on collapse would re-parse the
  // base-map data on every toggle.
  const hasOpenedRef = useRef(false);
  if (expanded || flyTo) hasOpenedRef.current = true;

  // Fetch only while visible: a collapsed drawer must not pay for scope
  // changes (typing in search fires one 100k-row query per key otherwise).
  // The MapLibre instance itself stays mounted across collapses regardless.
  const { points } = useMapPoints({
    enabled: expanded,
    status,
    collectionId,
    includeDescendants,
    base,
    search,
    filters,
    catalogKey,
    refreshToken,
  });

  if (!hasOpenedRef.current) return <div className="min-h-0 overflow-hidden" data-testid="map-drawer" />;

  return (
    <div
      className={`relative min-h-0 overflow-hidden ${expanded ? "border-b border-border/60" : ""}`}
      data-testid="map-drawer"
      data-expanded={expanded ? "true" : "false"}
    >
      <Suspense
        fallback={
          <div className="flex h-full items-center justify-center bg-chrome text-[12px] text-muted2">
            {t("map.loading")}
          </div>
        }
      >
        <PhotoMap
          points={points}
          visible={expanded}
          onViewportChange={onViewportChange}
          onSelectAsset={onSelectAsset}
          flyTo={flyTo}
          fitBounds={fitBounds}
          onlineBase={onlineProvider(api)}
          chinese={i18n.language?.startsWith("zh")}
          satellite={satellite}
          onSatelliteChange={setSatellite}
          onlineLabels={{ satellite: t("map.satellite"), legal: t("map.legal") }}
          onOpenLink={(url) => api.openExternal(url)}
          levelLabels={{
            world: t("map.level.world"),
            region: t("map.level.region"),
            city: t("map.level.city"),
          }}
          statusLabels={{
            loading: t("map.loading"),
            error: t("map.error"),
            retry: t("map.retry"),
          }}
        />
      </Suspense>
    </div>
  );
}
