import { useCallback, useState } from "react";

// Keep the original targets while Settings is open. A catalog switch drops
// the pending request, including any Inspector callback for the old photo.
export default function useAnnotationJob(catalogPath) {
  const [request, setRequest] = useState(null);
  if (request && request.catalogPath !== catalogPath) setRequest(null);

  const annotate = useCallback((assetIds, opts = {}) => {
    const ids = Array.isArray(assetIds) ? [...new Set(assetIds.filter(Boolean))] : [];
    const scope = opts.scope || (opts.collectionId ? "collection" : "selection");
    if (!catalogPath || (scope === "selection" && !ids.length) || (scope === "collection" && !opts.collectionId)) return;
    setRequest({
      catalogPath,
      single: opts.single,
      payload: {
        scope,
        onlyMissing: opts.onlyMissing !== false,
        assetIds: scope === "selection" ? ids : null,
        collectionId: opts.collectionId || null,
        includeDescendants: scope === "collection" && opts.includeDescendants !== false,
      },
    });
  }, [catalogPath]);

  return { annotate, request, dismiss: () => setRequest(null) };
}
