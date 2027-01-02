import { useCallback, useState } from "react";

let requests = 0;

// Keep the original targets while Settings is open. A catalog switch drops
// the pending request, including any Inspector callback for the old photo.
export default function useAnnotationJob(catalogPath) {
  const [request, setRequest] = useState(null);
  if (request && request.catalogPath !== catalogPath) setRequest(null);

  const annotate = useCallback((assetIds, opts = {}) => {
    const ids = Array.isArray(assetIds) ? [...new Set(assetIds.filter(Boolean))] : [];
    // One request for all of them: a second would replace the first.
    const collections = [...new Set([].concat(opts.collectionId || []))];
    const scope = opts.scope || (collections.length ? "collection" : "selection");
    if (!catalogPath || (scope === "selection" && !ids.length) || (scope === "collection" && !collections.length)) return;
    setRequest({
      id: ++requests,
      catalogPath,
      single: opts.single,
      payload: {
        scope,
        onlyMissing: opts.onlyMissing !== false,
        assetIds: scope === "selection" ? ids : null,
        collectionId: collections.length > 1 ? collections : collections[0] || null,
        includeDescendants: scope === "collection" && opts.includeDescendants !== false,
      },
    });
  }, [catalogPath]);

  return { annotate, request, dismiss: () => setRequest(null) };
}
