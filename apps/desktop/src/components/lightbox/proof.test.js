import { describe, expect, it } from "vitest";
import { PRESETS, paperWhite, presetTable, proofPixels } from "../../../shared/proof.mjs";

const point = ({ size, table }, r, g, b) => [...table.subarray((r + g * size + b * size * size) * 4).subarray(0, 4)];
const look = (extra) => ({ ...presetTable("matte"), warn: false, gray: false, original: false, ...extra });
const shown = (rgb, given) => [...proofPixels(new Uint8ClampedArray([...rgb, 255]), given)].slice(0, 3);

describe("the preset papers", () => {
  // The table of docs/soft-proof-design.md, section 3.
  it.each([
    ["glossy", [242, 244, 249], 14],
    ["matte", [240, 240, 246], 42],
    ["fineArt", [245, 243, 238], 44],
  ])("%s has its white and its black", (name, white, black) => {
    const paper = presetTable(name);
    point(paper, 32, 32, 32).slice(0, 3).forEach((v, i) => expect(Math.abs(v - white[i]), `white ${i}`).toBeLessThanOrEqual(1));
    point(paper, 0, 0, 0).slice(0, 3).forEach((v, i) => expect(Math.abs(v - black), `black ${i}`).toBeLessThanOrEqual(1));
    expect(paperWhite(paper).map((v) => Math.round(v * 255))).toEqual(point(paper, 32, 32, 32).slice(0, 3));
  });

  it("say nothing of what they can't print", () => {
    for (const name of Object.keys(PRESETS)) {
      const { table } = presetTable(name);
      expect(table.some((value, i) => i % 4 === 3 && value > 0), name).toBe(false);
    }
  });

  it("have red vary fastest", () => {
    const [r, g, b] = point(presetTable("glossy"), 32, 0, 0);
    expect(r).toBeGreaterThan(200);
    expect(Math.max(g, b)).toBeLessThan(60);
  });
});

describe("a proof without a GPU", () => {
  it("puts the photo on the paper", () => {
    const paper = presetTable("matte");
    expect(shown([255, 255, 255], look())).toEqual(point(paper, 32, 32, 32).slice(0, 3));
    expect(shown([0, 0, 0], look())).toEqual(point(paper, 0, 0, 0).slice(0, 3));
  });

  it("shows the photo as it is while asked to", () => {
    expect(shown([10, 200, 90], look({ original: true, warn: true }))).toEqual([10, 200, 90]);
  });

  it("is of the black and white photo, not a gray paper", () => {
    const [r, g, b] = shown([255, 255, 255], look({ gray: true }));
    expect(b).toBeGreaterThan(r);
    expect(b).toBeGreaterThan(g);
    const asked = shown([200, 40, 40], look({ gray: true, original: true }));
    expect(asked[0]).toBe(asked[1]);
  });

  it("marks what is far enough off, when asked to", () => {
    const { size, table } = presetTable("glossy");
    const far = Uint8Array.from(table, (value, i) => (i % 4 === 3 ? 60 : value));
    const near = Uint8Array.from(table, (value, i) => (i % 4 === 3 ? 40 : value));
    const green = [20, 220, 60];
    const marked = shown(green, { size, table: far, warn: true });
    expect(marked[0]).toBe(255);
    expect(marked[1]).toBeLessThan(45);
    expect(shown(green, { size, table: near, warn: true })).toEqual(shown(green, { size, table, warn: false }));
    expect(shown(green, { size, table: far, warn: false })).toEqual(shown(green, { size, table, warn: false }));
  });
});
