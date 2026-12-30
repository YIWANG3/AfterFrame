import { expect, it } from "vitest";
import cases from "../../../../tests/disk_names.json";
import { isNameOf, nameMeaning, stemOf } from "../../shared/fileNames.mjs";

it.each(cases.is_of)("%s of %s: %s, as the sidecar has it", (name, stem, expected) => {
  expect(isNameOf(name, stem)).toBe(expected);
});

it("reads a whole name out of a path, and knows two of the same photos", () => {
  expect([stemOf("/a b/IMG_1.JPG"), stemOf("D:\\a\\IMG_1.JPG"), stemOf("IMG_1"), stemOf(".jpg"), stemOf("a.txt")]).toEqual(["IMG_1", "IMG_1", null, null, null]);
  expect(nameMeaning("IMG_1.jpg")).toBe(nameMeaning("img_1.CR3"));
  expect(nameMeaning("IMG_1.jpg")).not.toBe(nameMeaning("IMG_1"));
});
