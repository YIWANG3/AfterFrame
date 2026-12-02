// People in the demo, shown rather than run: the wall, naming and correcting
// are the app's own, the recognition (desktop only) is a result made earlier.
// The portraits are AI-generated and show nobody real; the face boxes were
// measured on them with Apple's Vision.

import { browserBridge } from "../api/browser/bridge";
import { assets, emitCatalogChanged } from "../api/browser/state";
import { ingestFile } from "../api/browser/files";

const files = import.meta.glob("../../demo-assets/people/*.jpg", { query: "?url", import: "default", eager: true });
const urlOf = (photo) => files[`../../demo-assets/people/${photo}.jpg`];

// Each person's faces: the photo it is in and its box there ([x, y, w, h], 0 to 1).
const FACES = {
  linxi: [
    ["linxi-3", [0.236, 0.188, 0.496, 0.372]], ["linxi-0", [0.232, 0.183, 0.508, 0.381]],
    ["linxi-1", [0.358, 0.188, 0.294, 0.220]], ["linxi-2", [0.407, 0.262, 0.346, 0.259]],
    ["linxi-4", [0.263, 0.183, 0.430, 0.323]],
    ["group-0", [0.103, 0.394, 0.225, 0.150]], ["group-1", [0.120, 0.409, 0.167, 0.111]],
  ],
  chenmo: [
    ["chenmo-3", [0.258, 0.200, 0.466, 0.349]], ["chenmo-0", [0.145, 0.247, 0.670, 0.502]],
    ["chenmo-1", [0.338, 0.260, 0.298, 0.223]], ["chenmo-2", [0.428, 0.203, 0.190, 0.142]],
    ["chenmo-4", [0.376, 0.323, 0.282, 0.211]],
    ["group-0", [0.397, 0.290, 0.225, 0.150]], ["group-1", [0.442, 0.361, 0.152, 0.101]],
  ],
  suying: [
    ["suying-3", [0.248, 0.145, 0.462, 0.347]], ["suying-0", [0.254, 0.172, 0.446, 0.335]],
    ["suying-1", [0.323, 0.213, 0.297, 0.223]], ["suying-2", [0.354, 0.208, 0.228, 0.171]],
    ["suying-4", [0.291, 0.324, 0.294, 0.220]],
    ["group-0", [0.667, 0.390, 0.225, 0.150]], ["group-1", [0.726, 0.375, 0.157, 0.105]],
  ],
  luqiao: [
    ["luqiao-3", [0.251, 0.178, 0.480, 0.360]], ["luqiao-0", [0.244, 0.173, 0.488, 0.366]],
    ["luqiao-1", [0.354, 0.225, 0.294, 0.220]], ["luqiao-2", [0.354, 0.182, 0.245, 0.184]],
    ["luqiao-4", [0.233, 0.258, 0.298, 0.223]],
  ],
};
// The sample library's own cat.
const CAT = { stem: "sample-15", box: [0.28, 0.12, 0.45, 0.48] };
const SCENES = ["4", "2", "1", "3", "0"];
const PHOTOS = [...SCENES.flatMap((n) => Object.keys(FACES).map((id) => `${id}-${n}`)), "group-1", "group-0"];
const SCAN_MS = 3200;

let groups = []; // { group_id, name, subject?, cover, faces: [{ face_id, asset, box }] }
let scanStarted = 0;
const assetOf = new Map(); // photo → asset

// Camera-style names: the photos don't say who is in them.
export async function addPeoplePhotos() {
  const blobs = await Promise.all(PHOTOS.map(async (photo) => (await fetch(urlOf(photo))).blob()));
  for (const [i, photo] of PHOTOS.entries()) {
    const file = new File([blobs[i]], `IMG_${2001 + i}.jpg`, { type: "image/jpeg", lastModified: Date.now() });
    assetOf.set(photo, await ingestFile(file));
  }
  emitCatalogChanged("assets");
}

// The scan's result; the visitor's own Scan finds the same.
export function findPeople() {
  groups = Object.entries(FACES).map(([id, faces]) => ({
    group_id: id,
    name: null,
    faces: faces.map(([photo, box], i) => ({ face_id: `${id}-${i}`, asset: assetOf.get(photo), box })).filter((face) => face.asset),
  }));
  const cat = assets.find((asset) => asset.stem === CAT.stem);
  if (cat) groups.push({ group_id: "cat", name: null, subject: "cat", faces: [{ face_id: "cat-0", asset: cat, box: CAT.box }] });
  retag();
}

// The gallery's person filter reads who a photo shows from the record.
function retag() {
  for (const asset of assets) asset.person_groups = [];
  for (const group of groups) for (const face of group.faces) face.asset.person_groups.push(group.group_id);
  groups = groups.filter((group) => group.faces.length);
}

const find = (id) => groups.find((group) => group.group_id === id);
const faceRow = ({ face_id, asset, box }) => ({
  face_id, asset_id: asset.asset_id, image_path: asset.image_path, preview_path: asset.image_path, bounding_box: box,
});
function row(group) {
  const cover = group.faces.find((face) => face.face_id === group.cover) || group.faces[0];
  return {
    group_id: group.group_id, name: group.name, subject: group.subject || "person", state: group.name ? "confirmed" : "suggested",
    face_count: group.faces.length, cover_face_id: cover?.face_id,
    cover_image_path: cover?.asset.image_path, cover_preview_path: cover?.asset.image_path, cover_bbox: cover?.box,
  };
}
function takeOut(faceIds) {
  const taken = [];
  for (const group of groups) {
    taken.push(...group.faces.filter((face) => faceIds.includes(face.face_id)));
    group.faces = group.faces.filter((face) => !faceIds.includes(face.face_id));
  }
  return taken;
}

export function fakePeople() {
  browserBridge.capabilities = { ...browserBridge.capabilities, people: true };
  Object.assign(browserBridge, {
    getPeopleSettings: async () => ({ activeModelKey: "demo" }),
    startPeopleIndex: async () => { scanStarted = Date.now(); return browserBridge.getPeopleIndexStatus(); },
    getPeopleIndexStatus: async () => {
      if (!scanStarted) return { active: false, status: "idle", progress: 0, result: groups.length ? { pets: 1 } : null };
      const progress = (Date.now() - scanStarted) / SCAN_MS;
      if (progress < 1) return { active: true, status: "running", progress };
      scanStarted = 0;
      if (!groups.length) findPeople();
      return { active: false, status: "succeeded", progress: 1, result: { pets: 1 } };
    },
    listPeopleGroups: async () => groups.map(row),
    peopleGroupDetail: async ({ groupId, faceOffset = 0 }) => {
      const group = find(groupId);
      if (!group) return null;
      return {
        ...row(group),
        photo_count: new Set(group.faces.map((face) => face.asset.asset_id)).size,
        faces: group.faces.map(faceRow).slice(faceOffset),
      };
    },
    similarPeopleGroups: async ({ groupId }) => groups.filter((group) => group.group_id !== groupId && group.name && !group.subject).map(row),
    renamePeopleGroup: async ({ groupId, name }) => { find(groupId).name = name; return row(find(groupId)); },
    setPeopleGroupCover: async ({ groupId, faceId }) => { find(groupId).cover = faceId; return row(find(groupId)); },
    mergePeopleGroups: async ({ sourceGroupId, targetGroupId }) => {
      find(targetGroupId).faces.push(...find(sourceGroupId).faces);
      groups = groups.filter((group) => group.group_id !== sourceGroupId);
      retag();
      return row(find(targetGroupId));
    },
    setPeopleGroupState: async ({ groupId }) => { groups = groups.filter((group) => group.group_id !== groupId); retag(); },
    setPeopleGroupsState: async ({ groupIds }) => { groups = groups.filter((group) => !groupIds.includes(group.group_id)); retag(); },
    removeFaceFromPerson: async ({ faceIds = [], faceId }) => { takeOut(faceId ? [faceId] : faceIds); retag(); },
    assignFaceToPerson: async ({ faceIds = [], faceId, groupId, name }) => {
      const taken = takeOut(faceId ? [faceId] : faceIds);
      let target = find(groupId);
      if (!target) { target = { group_id: `new-${Date.now()}`, name: name || null, faces: [] }; groups.push(target); }
      target.faces.push(...taken);
      retag();
      return row(target);
    },
  });
}
