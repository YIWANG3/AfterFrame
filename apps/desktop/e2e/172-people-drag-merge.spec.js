// Drag-and-drop merging on the People & Pets wall (PeopleView.jsx,
// peopleDrag.js): dragging one group (or a multi-selection) onto another
// compatible group highlights it as a merge target, confirms, and merges the
// faces/photos into the surviving group. Dragging a named group onto an
// unnamed one preserves the name; cross-species drags (cat onto dog or person)
// are rejected without opening a dialog.

const path = require("path");
const { execFileSync } = require("child_process");
const { test, expect } = require("@playwright/test");
const { launchApp, closeApp, lacks, galleryCards } = require("./helpers/app");

test.skip(lacks("people"), "people and pet recognition are macOS-only for now (electron/capabilities.js)");

const RED = "image_043092868eca02056a532a60";
const ORANGE = "image_6769ac07942cbb7a54186197";
const YELLOW = "image_fb9ba92d76611cf38f9ee5e8";
const GREEN = "image_e1fc5ae1a46b164b3c1aca60";
const TEAL = "image_bee90881397922cedde05ced";
const BLUE = "image_3463b48af7692633b36a49ca";

const LANDMARKS = "[0.3,0.3,0.4,0.3,0.35,0.4,0.31,0.5,0.39,0.5]";
const face = (id, asset, model, subject, landmarks) => `('${id}', '${asset}', '${model}', 'e2e', '[0.2,0.2,0.5,0.5]', '${landmarks}', 'standard', 0.9, x'00000000', '${subject}')`;

const SEED = `
INSERT INTO face_models (model_id, model_version, kind, manifest_hash) VALUES
  ('arcface-r100-coreml', 'e2e', 'arcface', 'f'), ('dinov2-small-coreml', 'e2e', 'pet', 'p');
INSERT INTO asset_faces (face_id, asset_id, model_id, model_version, bbox_json, landmarks_json, quality, detection_confidence, embedding_blob, subject) VALUES
  ${face("face_ann_1", TEAL, "arcface-r100-coreml", "person", LANDMARKS)},
  ${face("face_ann_2", BLUE, "arcface-r100-coreml", "person", LANDMARKS)},
  ${face("face_p1_1", RED, "arcface-r100-coreml", "person", LANDMARKS)},
  ${face("face_p1_2", ORANGE, "arcface-r100-coreml", "person", LANDMARKS)},
  ${face("face_p2_1", YELLOW, "arcface-r100-coreml", "person", LANDMARKS)},
  ${face("face_p3_1", GREEN, "arcface-r100-coreml", "person", LANDMARKS)},
  ${face("face_p4_1", TEAL, "arcface-r100-coreml", "person", LANDMARKS)},
  ${face("face_cat_1", RED, "dinov2-small-coreml", "cat", "[0.3,0.25,0.2,0.2]")},
  ${face("face_cat_2", ORANGE, "dinov2-small-coreml", "cat", "[]")},
  ${face("face_cat_3", YELLOW, "dinov2-small-coreml", "cat", "[]")},
  ${face("face_dog_1", GREEN, "dinov2-small-coreml", "dog", "[]")};
INSERT INTO person_groups (group_id, model_id, model_version, name, state, subject) VALUES
  ('person_ann', 'arcface-r100-coreml', 'e2e', 'Ann', 'confirmed', 'person'),
  ('person_p1', 'arcface-r100-coreml', 'e2e', NULL, 'candidate', 'person'),
  ('person_p2', 'arcface-r100-coreml', 'e2e', NULL, 'candidate', 'person'),
  ('person_p3', 'arcface-r100-coreml', 'e2e', NULL, 'candidate', 'person'),
  ('person_p4', 'arcface-r100-coreml', 'e2e', NULL, 'candidate', 'person'),
  ('pet_mochi', 'dinov2-small-coreml', 'e2e', 'Mochi', 'confirmed', 'cat'),
  ('pet_cat2', 'dinov2-small-coreml', 'e2e', NULL, 'candidate', 'cat'),
  ('pet_dog', 'dinov2-small-coreml', 'e2e', 'Biscuit', 'confirmed', 'dog');
INSERT INTO person_group_faces (group_id, face_id) VALUES
  ('person_ann', 'face_ann_1'), ('person_ann', 'face_ann_2'),
  ('person_p1', 'face_p1_1'), ('person_p1', 'face_p1_2'),
  ('person_p2', 'face_p2_1'),
  ('person_p3', 'face_p3_1'),
  ('person_p4', 'face_p4_1'),
  ('pet_mochi', 'face_cat_1'), ('pet_mochi', 'face_cat_2'),
  ('pet_cat2', 'face_cat_3'),
  ('pet_dog', 'face_dog_1');
`;

let ctx;
let catalogDir;
const mod = process.platform === "darwin" ? "Meta" : "Control";
const w = () => ctx.window;
const tile = (id) => w().locator(`[data-person-group="${id}"]`);
const tiles = () => w().locator("[data-person-group]");

// Dispatches HTML5 drag events from source tile's draggable avatar button onto
// target tile, optionally checking whether the target highlighted mid-drag.
async function dragTile(sourceId, targetId, { expectHighlight = true } = {}) {
  const sourceBtn = tile(sourceId).locator("button").first();
  const target = tile(targetId);
  const transfer = await w().evaluateHandle(() => new DataTransfer());
  await sourceBtn.dispatchEvent("dragstart", { dataTransfer: transfer });
  await target.dispatchEvent("dragover", { dataTransfer: transfer });
  if (expectHighlight) {
    await expect(target).toHaveAttribute("data-merge-target", "true");
    await expect(target.getByTestId("merge-drop-badge")).toHaveText("Merge");
  } else {
    await expect(target).not.toHaveAttribute("data-merge-target", "true");
    await expect(target.getByTestId("merge-drop-badge")).toHaveCount(0);
  }
  await target.dispatchEvent("drop", { dataTransfer: transfer });
  await sourceBtn.dispatchEvent("dragend", { dataTransfer: transfer });
  await transfer.dispose();
}

test.beforeAll(async () => {
  ctx = await launchApp({
    testName: "people-drag-merge",
    peopleModel: "stub",
    petModel: "stub",
    prepareCatalog(dir) { catalogDir = dir; },
  });
  await expect(galleryCards(w()).first()).toBeVisible({ timeout: 15_000 });
  execFileSync("sqlite3", ["-cmd", ".timeout 10000", path.join(catalogDir, "catalog.sqlite3"), SEED]);
  await w().getByRole("navigation").first().getByRole("button", { name: "People & Pets", exact: true }).click();
  await expect(w().getByRole("heading", { name: "People & Pets", exact: true })).toBeVisible();
  await w().getByRole("button", { name: "Refresh" }).click();
  await expect(tiles()).toHaveCount(8, { timeout: 10_000 });
});

test.afterAll(async () => {
  if (ctx) await closeApp(ctx.app, ctx.userDataDir);
});

test("cross-species drags (cat onto dog or person) are ignored without merging", async () => {
  await dragTile("pet_mochi", "pet_dog", { expectHighlight: false });
  await expect(w().getByRole("button", { name: "Merge", exact: true })).toHaveCount(0);
  await dragTile("pet_mochi", "person_ann", { expectHighlight: false });
  await expect(w().getByRole("button", { name: "Merge", exact: true })).toHaveCount(0);
  await expect(tiles()).toHaveCount(8);
});

test("dragging an unnamed person onto a named person confirms and merges (real pointer drag)", async () => {
  // Real mouse dragTo verifies Chromium starts drag from the avatar button.
  await tile("person_p1").locator("button").first().dragTo(tile("person_ann").locator("button").first());
  await expect(w().getByText("Merge into “Ann”?")).toBeVisible();
  await expect(w().getByText("All 4 faces will be combined into one group.")).toBeVisible();
  // Cancelling keeps both tiles untouched.
  await w().getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(tile("person_p1")).toHaveCount(1);
  await expect(tile("person_ann")).toContainText("2 faces");

  await dragTile("person_p1", "person_ann", { expectHighlight: true });
  await expect(w().getByText("Merge into “Ann”?")).toBeVisible();
  await w().getByRole("button", { name: "Merge", exact: true }).click();
  await expect(w().getByText("Merged into “Ann”")).toBeVisible({ timeout: 10_000 });
  await expect(tile("person_p1")).toHaveCount(0);
  await expect(tile("person_ann")).toContainText("4 faces");
  await expect(w().locator("aside").getByText("4 faces", { exact: true })).toBeVisible({ timeout: 10_000 });
});

test("dragging a named group onto an unnamed group preserves the name for both people and pets", async () => {
  await dragTile("person_ann", "person_p2", { expectHighlight: true });
  await expect(w().getByText("Merge into “Ann”?")).toBeVisible();
  await expect(w().getByText("All 5 faces will be combined into one group.")).toBeVisible();
  await w().getByRole("button", { name: "Merge", exact: true }).click();
  await expect(tile("person_p2")).toHaveCount(0);
  await expect(tile("person_ann")).toContainText("Ann");
  await expect(tile("person_ann")).toContainText("5 faces");

  await dragTile("pet_mochi", "pet_cat2", { expectHighlight: true });
  await expect(w().getByText("Merge into “Mochi”?")).toBeVisible();
  await expect(w().getByText("All 3 photos will be combined into one group.")).toBeVisible();
  await w().getByRole("button", { name: "Merge", exact: true }).click();
  await expect(w().getByText("Merged into “Mochi”")).toBeVisible({ timeout: 10_000 });
  await expect(tile("pet_cat2")).toHaveCount(0);
  await expect(tile("pet_mochi")).toContainText("Mochi");
  await expect(tile("pet_mochi")).toContainText("3 photos");
});

test("multi-selected groups merge together in one drop and persist after refresh", async () => {
  await tile("person_p3").locator("button").first().click();
  await tile("person_p4").locator("button").first().click({ modifiers: [mod] });
  await expect(w().getByText("2 groups selected", { exact: true })).toBeVisible();

  await dragTile("person_p3", "person_ann", { expectHighlight: true });
  await expect(w().getByText("Merge 2 groups into “Ann”?")).toBeVisible();
  await expect(w().getByText("All 7 faces will be combined into one group.")).toBeVisible();
  await w().getByRole("button", { name: "Merge", exact: true }).click();

  await expect(tile("person_p3")).toHaveCount(0);
  await expect(tile("person_p4")).toHaveCount(0);
  await expect(tile("person_ann")).toContainText("7 faces");

  // Reload from the sidecar database: the merges persisted.
  await w().getByRole("button", { name: "Refresh" }).click();
  await expect(tiles()).toHaveCount(3);
  await expect(tile("person_ann")).toContainText("7 faces");
  await expect(tile("pet_mochi")).toContainText("3 photos");
  await expect(tile("pet_dog")).toContainText("1 photo");
});
