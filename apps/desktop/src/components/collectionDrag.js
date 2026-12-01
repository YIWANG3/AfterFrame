// Collections being dragged, from the sidebar's tree or the manager page's
// cards, to wherever one can go (a sidebar row, the top-level zone, another
// card). A drag's data cannot be read until the drop, but where a drag can
// land depends on which collections it carries, so the ids are kept here too
// for the dragover handlers. The data type marks the drag as ours.

export const COLLECTION_DRAG_TYPE = "application/x-afterframe-folder";

let dragging = [];

export function startCollectionDrag(dataTransfer, ids) {
  dragging = [...ids];
  dataTransfer.setData(COLLECTION_DRAG_TYPE, JSON.stringify(dragging));
  dataTransfer.effectAllowed = "move";
}

// The collections this drag carries, or [] when it carries none.
export function draggedCollections(event) {
  const types = [...(event?.dataTransfer?.types || [])];
  return types.includes(COLLECTION_DRAG_TYPE) ? dragging : [];
}

export function endCollectionDrag() {
  dragging = [];
}
