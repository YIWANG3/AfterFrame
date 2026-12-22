import { expect, it } from "vitest";
import { getCachedAnnotation, getVersion, invalidateAnnotations, seedAnnotations } from "./annotationStore";

it("two catalog changes before the next browse invalidate the annotation cache only once", () => {
  seedAnnotations([{ asset_id: "photo", annotation: { caption: "Harbour" } }]);
  const before = getVersion();

  invalidateAnnotations();
  expect(getCachedAnnotation("photo")).toBeUndefined();
  expect(getVersion()).toBe(before + 1);

  // A second change can arrive while the first refresh is still in flight.
  invalidateAnnotations();
  expect(getVersion()).toBe(before + 1);
});
