import assert from "node:assert/strict";
import test from "node:test";
import { coarsePlace } from "./photo-metadata.mjs";

test("coarsePlace: a tenth of a degree, the city and not the spot", () => {
  assert.deepEqual(coarsePlace({ latitude: 37.80734, longitude: -122.47538 }), { gps_latitude: 37.8, gps_longitude: -122.5 });
  assert.deepEqual(coarsePlace({ latitude: 40.7589, longitude: -73.9851 }), { gps_latitude: 40.8, gps_longitude: -74 });
  assert.deepEqual(coarsePlace({ latitude: -33.8568, longitude: 151.2153 }), { gps_latitude: -33.9, gps_longitude: 151.2 });
  // Rounding a small negative to zero gives zero, not -0.
  assert.ok(Object.is(coarsePlace({ latitude: 51.5, longitude: -0.04 }).gps_longitude, 0));
});

test("coarsePlace: no place without a fix", () => {
  assert.equal(coarsePlace({}), null);
  assert.equal(coarsePlace({ latitude: 37.8 }), null);
  assert.equal(coarsePlace({ latitude: null, longitude: null }), null);
  assert.equal(coarsePlace({ latitude: "x", longitude: 1 }), null);
  // A phone with no fix writes 0, 0.
  assert.equal(coarsePlace({ latitude: 0, longitude: 0 }), null);
});
