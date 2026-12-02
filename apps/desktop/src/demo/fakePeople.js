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
  xingtong: [
    ["xingtong-1", [0.377, 0.301, 0.230, 0.173]], ["xingtong-0", [0.235, 0.255, 0.493, 0.370]],
    ["xingtong-2", [0.452, 0.173, 0.075, 0.134]], ["xingtong-3", [0.364, 0.260, 0.203, 0.152]],
    ["xingtong-4", [0.452, 0.174, 0.098, 0.148]], ["xingtong-5", [0.348, 0.323, 0.315, 0.419]],
    ["group-0", [0.455, 0.272, 0.071, 0.126]],
  ],
  rena: [
    ["rena-1", [0.410, 0.350, 0.195, 0.146]], ["rena-0", [0.200, 0.344, 0.568, 0.426]],
    ["rena-2", [0.458, 0.314, 0.039, 0.069]], ["rena-3", [0.394, 0.272, 0.201, 0.151]],
    ["rena-4", [0.429, 0.221, 0.114, 0.172]], ["rena-5", [0.335, 0.264, 0.317, 0.423]],
    ["group-0", [0.357, 0.192, 0.067, 0.120]],
  ],
  yunxi: [
    ["yunxi-1", [0.356, 0.331, 0.233, 0.175]], ["yunxi-0", [0.217, 0.314, 0.561, 0.421]],
    ["yunxi-2", [0.484, 0.334, 0.071, 0.127]], ["yunxi-3", [0.377, 0.304, 0.162, 0.122]],
    ["yunxi-4", [0.429, 0.253, 0.125, 0.188]], ["yunxi-5", [0.421, 0.291, 0.139, 0.185]],
    ["group-0", [0.559, 0.187, 0.069, 0.123]],
  ],
  dora: [
    ["dora-1", [0.324, 0.272, 0.323, 0.242]], ["dora-0", [0.246, 0.310, 0.527, 0.395]],
    ["dora-2", [0.474, 0.222, 0.086, 0.153]], ["dora-3", [0.360, 0.270, 0.238, 0.178]],
    ["dora-4", [0.530, 0.218, 0.135, 0.203]], ["dora-5", [0.397, 0.248, 0.177, 0.235]],
    ["group-0", [0.502, 0.620, 0.080, 0.143]],
  ],
};
// The sample library's own cat.
const CAT = { stem: "sample-15", box: [0.28, 0.12, 0.45, 0.48] };
const SCENES = ["5", "4", "0", "3", "2", "1"];
const PHOTOS = [...SCENES.flatMap((n) => Object.keys(FACES).map((id) => `${id}-${n}`)), "group-0"];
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
