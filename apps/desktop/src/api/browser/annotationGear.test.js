import { describe, expect, it } from "vitest";
import cases from "../../../../../tests/annotation_gear_cases.json";
import { gearCheck } from "./annotationGear";
import { parseTags } from "./llm";

describe("capture gear in browser annotations", () => {
  it.each(cases)("checks whole tags against $metadata", ({ metadata, drop, keep }) => {
    const conflicts = gearCheck(metadata);
    for (const tag of drop) expect(conflicts(tag, tag, "gear"), tag).toBe(true);
    for (const tag of keep) expect(conflicts(tag, tag, "gear"), tag).toBe(false);
    for (const tag of [...drop, ...keep]) expect(conflicts(tag, tag, "subject"), tag).toBe(false);
  });

  it("keeps pictured gear even if the model also named it as the capturing camera", () => {
    expect(parseTags({ gear: ["Sony"], subject: ["sony"] }, 1)).toEqual({ tags: ["Sony"], groupsOf: { Sony: "subject" } });
    for (const raw of [{ subject: ["Sony"], gear: ["Sony"] }, { gear: ["Sony"], subject: ["Sony"] }]) {
      expect(parseTags(raw, 1)).toEqual({ tags: ["Sony"], groupsOf: { Sony: "subject" } });
    }
  });

  it("distinguishes explicit claims and gear aliases from ambiguous flat replies", () => {
    const conflicts = gearCheck({ camera_make: "FUJIFILM" });
    expect(conflicts("A7R4", "alpha body", "gear")).toBe(true);
    expect(conflicts("alias", "A7R4", "gear")).toBe(true);
    expect(conflicts("shot on Sony", "shot on Sony")).toBe(true);
    expect(conflicts("拍摄设备：佳能", "拍摄设备：佳能")).toBe(true);
    expect(conflicts("Z8", "Z8")).toBe(false);
  });
});
