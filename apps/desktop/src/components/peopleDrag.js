// People and pet groups being dragged on the People & Pets wall (PeopleView)
// onto another group to merge them. Like collectionDrag.js, the ids are kept
// in module state as well as dataTransfer because browsers hide drag data
// during dragover while we still need to judge compatibility per hovered tile.

export const PEOPLE_DRAG_TYPE = "application/x-afterframe-person-group";

let draggingIds = [];
let originId = null;

export function startPeopleDrag(dataTransfer, ids, fromId = ids[0] || null) {
  draggingIds = [...new Set(ids)].filter(Boolean);
  originId = fromId || draggingIds[0] || null;
  if (dataTransfer) {
    dataTransfer.setData(PEOPLE_DRAG_TYPE, JSON.stringify(draggingIds));
    dataTransfer.effectAllowed = "move";
  }
}

// The group ids carried by this drag, or [] if it is not a people-group drag.
export function draggedPeople(event) {
  const types = [...(event?.dataTransfer?.types || [])];
  if (!types.includes(PEOPLE_DRAG_TYPE)) return [];
  if (draggingIds.length) return draggingIds;
  try {
    const raw = event?.dataTransfer?.getData?.(PEOPLE_DRAG_TYPE);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

export function draggedPeopleOrigin() {
  return originId;
}

export function endPeopleDrag() {
  draggingIds = [];
  originId = null;
}

// Mirrors merge_person_groups in services/sidecar/src/media_workspace/db/people.py:
// different groups, same subject (person / cat / dog), and same model space.
export function canMergeGroups(source, target) {
  if (!source || !target) return false;
  if (source.group_id === target.group_id) return false;
  if ((source.subject || "person") !== (target.subject || "person")) return false;
  if ((source.model_id || "") !== (target.model_id || "")) return false;
  if ((source.model_version || "") !== (target.model_version || "")) return false;
  return true;
}

const isNamed = (group) => !!group?.name?.trim();

// Resolves a drop of `sourceIds` (started on `dragOriginId`) onto `targetId`:
// returns `{ survivor, absorbed, totalCount }` or `null` when the drop is not
// allowed (dropped on the drag origin, self, or any dragged group is a
// different species/model from the target).
//
// The drop target normally survives, keeping its name and cover. When the drop
// target is unnamed and at least one dragged group is named, that named group
// survives instead so dragging a named person or pet onto an unnamed cluster
// never discards the name.
export function planGroupMerge(groups, sourceIds, targetId, { dragOriginId = null } = {}) {
  if (!targetId || !Array.isArray(sourceIds) || !sourceIds.length) return null;
  if (dragOriginId && targetId === dragOriginId) return null;
  const byId = new Map((groups || []).map((group) => [group.group_id, group]));
  const target = byId.get(targetId);
  if (!target) return null;
  const uniqueSourceIds = [...new Set(sourceIds)].filter((id) => id && id !== targetId);
  if (!uniqueSourceIds.length) return null;
  const sources = uniqueSourceIds.map((id) => byId.get(id)).filter(Boolean);
  if (sources.length !== uniqueSourceIds.length) return null;
  if (!sources.every((source) => canMergeGroups(source, target))) return null;

  let survivor = target;
  let absorbed = sources;
  if (!isNamed(target)) {
    const namedSource = sources.find(isNamed);
    if (namedSource) {
      survivor = namedSource;
      absorbed = [target, ...sources.filter((item) => item.group_id !== namedSource.group_id)];
    }
  }
  const totalCount = (Number(survivor.face_count) || 0)
    + absorbed.reduce((sum, item) => sum + (Number(item.face_count) || 0), 0);
  return { survivor, absorbed, totalCount };
}
