// How the Frame panel draws a template's thumbnail (frameThumbnails.js, R2's C9): the
// template put on the edit as the panel puts it on, planned on the small picture of the
// photo as it is seen, and nothing of the photo's own pixels; one task each.

import { beforeEach, describe, expect, it, vi } from "vitest";

// The env: laid out at once, with the logos of the test's.
const envs = vi.hoisted(() => ({ made: [], late: new Set() }));
vi.mock("./frameEnv", async () => {
  const { withColors } = await import("../doc/frameColors");
  const { resolveArtboard } = await import("../doc/layout");
  const { EXIF, envOf, logoOfNeed } = await import("../doc/testing/todaysFrame");
  return {
    SETTLE_LIMIT_MS: 10_000,
    envFor: (given) => {
      const pictures = new Map();
      const env = envOf(EXIF["Canon R5"], {
        logoImage: (need) => {
          const image = logoOfNeed(need);
          pictures.set(image.src, image);
          return image;
        },
      });
      const made = {
        given, exif: EXIF["Canon R5"], env, pictures,
        settle: async (doc, { limit }) => {
          made.limits.push(limit);
          if (envs.late.has(doc.artboards[0].children.find(({ type }) => type === "instance")?.component)) throw new Error("late");
          return withColors(doc, resolveArtboard(doc, env), env);
        },
        limits: [],
      };
      envs.made.push(made);
      return made;
    },
  };
});
// What is drawn, and with what.
const runs = vi.hoisted(() => []);
vi.mock("../render/executors", () => ({
  canvas2d: {
    run: async (plan, res, sink) => {
      if (plan.ops.some(({ op }) => op === "camera")) throw new Error("no camera here");
      runs.push({ plan, res, sink });
      const canvas = { width: plan.size.w, height: plan.size.h, toDataURL: (type, quality) => `${type} ${quality} ${plan.size.w}×${plan.size.h}` };
      return { canvas };
    },
  },
}));
const tasks = vi.hoisted(() => ({ count: 0 }));
vi.mock("../../../utils/nextTask", () => ({ nextTask: async () => { tasks.count += 1; } }));

import { affine, geometryFromLegacy } from "../../../../shared/editGeometry.mjs";
import { patchFeather } from "../doc/commands";
import { componentId } from "../doc/components";
import { componentOfTemplate, framedDocument } from "../doc/frameDocument";
import { openBoard, ownText } from "../doc/testing/boardEdit";
import { EXIF, savedTemplate } from "../doc/testing/todaysFrame";
import { thumbnailBase, thumbnailDepth } from "../doc/thumbnailDoc";
import { FRAME_TEMPLATES } from "../frameTemplates";
import { drawOrder, imageOf, planDocument } from "../render/renderPlan";
import { THUMB_MAX_EDGE, drawThumbnails } from "./frameThumbnails";

const template = (id) => FRAME_TEMPLATES.find((tpl) => tpl.id === id);
const MINE = { ...savedTemplate({}), id: "user:mine", name: "Mine" };
const TEMPLATES = [template("bar-id"), template("overlay-exif"), template("palette-card"), MINE];
// The photo turned, straightened and cropped, with a text on it: what is seen of it, small.
const GEOMETRY = geometryFromLegacy({ quarterTurns: 1, freeAngle: 7, normalizedCrop: { x: 0.1, y: 0.2, width: 0.5, height: 0.6 } });
const SMALL = { width: 260, height: 468 };
const editedDoc = () => openBoard().geometry(GEOMETRY).attach(ownText({ id: "words", text: "Words", x: 0.3, y: 0.7 })).doc;

const draw = (more) => drawThumbnails({
  doc: editedDoc(), small: SMALL, photoKey: "seen", templates: TEMPLATES, exif: {}, profile: {}, logos: null, blobs: null,
  resources: null, pictures: new Map(), ...more,
});

beforeEach(() => {
  runs.length = 0;
  envs.made.length = 0;
  envs.late.clear();
  tasks.count = 0;
});

describe("a template's thumbnail", () => {
  it("is planned on the small picture alone, whole: no crop, turn or angle of it, no other picture", async () => {
    const made = await draw();
    expect(runs).toHaveLength(TEMPLATES.length);
    const [{ given }] = envs.made;
    expect(envs.made).toHaveLength(1);
    expect(given).toMatchObject({ source: SMALL, photoKey: "seen" });
    for (const { plan, res, sink } of runs) {
      const image = imageOf(plan);
      expect(image.source.edit).toEqual({ quarterTurns: 0, flipX: false, flipY: false, freeAngle: 0, normalizedCrop: { x: 0, y: 0, width: 1, height: 1 } });
      expect(image.source.cut).toEqual({ x: 0, y: 0, width: SMALL.width, height: SMALL.height });
      expect(image).toMatchObject({ s1: { w: SMALL.width, h: SMALL.height }, k: 1, place: { w: SMALL.width, h: SMALL.height } });
      expect(image.source.sid).toBe(given.sid);
      expect(plan.target).toEqual({ kind: "thumbnail", maxEdge: THUMB_MAX_EDGE });
      expect(res).toMatchObject({ picture: SMALL, inMemory: true });
      expect(sink).toEqual({ kind: "raster" });
    }
    // Each the template put on, the text on the photo with it.
    expect(runs.map(({ plan }) => plan.ops.find(({ op }) => op === "image").children.some(({ id }) => id === "words"))).toEqual(TEMPLATES.map(() => true));
    expect(made.thumbs.size).toBe(TEMPLATES.length);
    expect([...made.thumbs.keys()]).toEqual(TEMPLATES.map(({ id }) => id));
    const [first] = runs;
    expect(made.thumbs.get("bar-id")).toBe(`image/jpeg 0.82 ${first.plan.size.w}×${first.plan.size.h}`);
    expect(made.aspect).toBe(first.plan.size.w / first.plan.size.h);
  });

  it("is of the template as the panel puts it on, the user's own ones too", async () => {
    const doc = editedDoc();
    await draw({ doc });
    const base = thumbnailBase(doc, SMALL);
    const sources = { [envs.made[0].given.sid]: { w: SMALL.width, h: SMALL.height } };
    const orders = runs.map(({ plan }) => drawOrder(plan));
    TEMPLATES.forEach((tpl, i) => {
      const framed = framedDocument(base, tpl, { exif: EXIF["Canon R5"] });
      expect(orders[i], tpl.id).toEqual(drawOrder(planDocument(framed, runs[i].plan.layout, { kind: "thumbnail" }, { sources })));
      expect(orders[i].some((id) => id.startsWith("frame/")), tpl.id).toBe(true);
    });
    expect(new Set(orders.map(String)).size).toBe(TEMPLATES.length);
  });

  it("is one task each, and the logos it was laid out with are drawn from the pictures given", async () => {
    const pictures = new Map([["data:mine", { src: "data:mine" }]]);
    await draw({ pictures });
    expect(tasks.count).toBe(TEMPLATES.length);
    expect([...pictures.keys()].some((src) => src.startsWith("data:logo"))).toBe(true);
    expect(pictures.has("data:mine")).toBe(true);
  });

  it("waits for what it is drawn with no longer than they all may, and is drawn with what came", async () => {
    envs.late.add(componentId(componentOfTemplate(template("overlay-exif")).def));
    const made = await draw({ limit: 5000 });
    expect(made.thumbs.size).toBe(TEMPLATES.length);
    const [{ limits }] = envs.made;
    expect(limits.every((limit) => limit <= 5000)).toBe(true);
    expect(limits).toEqual([...limits].sort((a, b) => b - a));
  });

  it("is none of one that cannot be drawn, and the others are", async () => {
    const made = await draw({ templates: [template("bar-id"), template("camera-screen"), MINE] });
    expect([...made.thumbs.keys()]).toEqual(["bar-id", MINE.id]);
  });

  // R4's 乙 15: the depth field is of the photo's own pixels, which the small picture is a
  // turned, straightened and cut copy of; it is put where they are on it.
  it("hides what is behind the subject where the photo's depth says, put on the small picture", async () => {
    const depth = { canvas: { width: 64, height: 48 }, fw: 64, fh: 48 };
    const doc = openBoard().geometry(GEOMETRY).run((given) => patchFeather(given, 0.3))
      .attach(ownText({ id: "behind", text: "Behind", x: 0.3, y: 0.7, zPosition: 0.5 })).doc;
    await draw({ doc, depth });
    expect(runs).toHaveLength(TEMPLATES.length);
    const { s1, toS1 } = thumbnailDepth(doc, SMALL);
    for (const { plan, res } of runs) {
      const image = imageOf(plan);
      expect(image.masks.depth).toMatchObject({ s1, matrix: affine.mul(image.source.matrix, toS1) });
      expect(res.depth).toBe(depth);
    }
    // Without the field, or with nothing behind, there is nothing to hide.
    for (const given of [{ doc, depth: null }, { doc: editedDoc(), depth }]) {
      runs.length = 0;
      await draw(given);
      expect(runs.map(({ plan }) => imageOf(plan).masks ?? null)).toEqual(TEMPLATES.map(() => null));
    }
  });

  it("is given up as soon as it is not wanted", async () => {
    let wanted = 2;
    const made = await draw({ isAlive: () => (wanted -= 1) > 0 });
    expect(made).toBeNull();
    expect(runs.length).toBeLessThan(TEMPLATES.length);
  });
});
