import { expect, it } from "vitest";
import {
  batchEnded, forgetRuns, getCachedAnnotation, getFailure, getVersion, invalidateAnnotations, isRunning, runEnded, runStarted, seedAnnotations,
} from "./annotationStore";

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

it("keeps why a photo's last run came to nothing, until it runs again or the library is another", () => {
  runStarted("a");
  expect([isRunning("a"), isRunning("b"), getFailure("a")]).toEqual([true, false, null]);
  runEnded("a", "annotation_key");
  invalidateAnnotations(); // what a batch or an edit does to the annotations
  expect([isRunning("a"), getFailure("a"), getFailure("b")]).toEqual([false, "annotation_key", null]);
  runStarted("a");
  expect(getFailure("a")).toBeNull();
  runEnded("a");
  expect(getFailure("a")).toBeNull();

  // A batch of other photos leaves it, and one that annotated this photo doesn't.
  batchEnded([{ asset_id: "b", error: "annotation_slow" }]);
  batchEnded(undefined);
  expect(getFailure("b")).toBe("annotation_slow");
  const annotatedAt = (ms) => seedAnnotations([{ asset_id: "b", annotation: { caption: "Harbour", updated_at: new Date(Date.now() + ms).toISOString() } }]);
  annotatedAt(-60_000);
  expect(getFailure("b")).toBe("annotation_slow");
  annotatedAt(1000);
  expect(getFailure("b")).toBeNull();
  batchEnded([{ asset_id: "b", error: "annotation_slow" }]);

  runStarted("a");
  batchEnded([{ asset_id: "b", error: "annotation_slow" }]);
  forgetRuns();
  expect([isRunning("a"), getFailure("b")]).toEqual([false, null]);
});
