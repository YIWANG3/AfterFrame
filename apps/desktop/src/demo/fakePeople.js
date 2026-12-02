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
  breeze: [
    ["breeze-1", [0.220, 0.255, 0.544, 0.306]],
    ["breeze-0", [0.238, 0.239, 0.495, 0.278]],
    ["breeze-2", [0.249, 0.315, 0.485, 0.273]],
    ["breeze-3", [0.227, 0.290, 0.525, 0.295]],
  ],
  suit: [
    ["suit-1", [0.374, 0.110, 0.259, 0.146]],
    ["suit-0", [0.388, 0.136, 0.219, 0.123]],
    ["suit-2", [0.369, 0.111, 0.231, 0.130]],
    ["suit-3", [0.351, 0.150, 0.249, 0.140]],
  ],
  beret: [
    ["beret-1", [0.404, 0.208, 0.271, 0.152]],
    ["beret-0", [0.363, 0.329, 0.243, 0.137]],
    ["beret-2", [0.391, 0.253, 0.292, 0.164]],
    ["beret-3", [0.331, 0.320, 0.251, 0.141]],
  ],
  fan: [
    ["fan-1", [0.399, 0.273, 0.244, 0.137]],
    ["fan-0", [0.417, 0.275, 0.222, 0.125]],
    ["fan-2", [0.412, 0.218, 0.239, 0.134]],
    ["fan-3", [0.400, 0.226, 0.255, 0.143]],
  ],
  jade: [
    ["jade-1", [0.243, 0.183, 0.383, 0.216]],
    ["jade-0", [0.181, 0.173, 0.292, 0.164]],
    ["jade-2", [0.335, 0.168, 0.445, 0.250]],
    ["jade-3", [0.245, 0.211, 0.364, 0.205]],
  ],
  blazer: [
    ["blazer-0", [0.248, 0.230, 0.425, 0.239]],
    ["blazer-1", [0.180, 0.126, 0.508, 0.286]],
    ["blazer-2", [0.139, 0.111, 0.319, 0.180]],
    ["blazer-3", [0.469, 0.345, 0.435, 0.245]],
  ],
  cherry: [
    ["cherry-1", [0.415, 0.286, 0.394, 0.221]],
    ["cherry-0", [0.259, 0.223, 0.402, 0.226]],
    ["cherry-2", [0.329, 0.264, 0.404, 0.227]],
    ["cherry-3", [0.332, 0.253, 0.310, 0.175]],
  ],
  shade: [
    ["shade-1", [0.343, 0.215, 0.265, 0.149]],
    ["shade-0", [0.419, 0.179, 0.239, 0.134]],
    ["shade-2", [0.350, 0.206, 0.260, 0.146]],
    ["shade-3", [0.406, 0.192, 0.275, 0.155]],
  ],
};
// The sample library's own cat.
const CAT = { stem: "sample-15", box: [0.28, 0.12, 0.45, 0.48] };
const SCENES = ["3", "2", "0", "1"];
const PHOTOS = SCENES.flatMap((n) => Object.keys(FACES).map((id) => `${id}-${n}`));
const SCAN_MS = 3200;

let groups = []; // { group_id, name, subject?, cover, faces: [{ face_id, asset, box }] }
let scanStarted = 0;
const assetOf = new Map(); // photo → asset

// Camera-style names: the photos don't say who is in them.
export async function addPeoplePhotos() {
  const blobs = await Promise.all(PHOTOS.map(async (photo) => (await fetch(urlOf(photo))).blob()));
  await Promise.all(PHOTOS.map(async (photo, i) => {
    const file = new File([blobs[i]], `IMG_${2001 + i}.jpg`, { type: "image/jpeg", lastModified: Date.now() });
    assetOf.set(photo, await ingestFile(file));
  }));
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
