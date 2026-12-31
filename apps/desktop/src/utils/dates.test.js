import { afterEach, describe, expect, it, vi } from "vitest";
import { dayBefore, isoDay, lastDayOfMonth, parseStamp } from "./dates";

const utc = { zoneless: "utc" };
const CALIFORNIA = "America/Los_Angeles";
const ZONES = [CALIFORNIA, "Asia/Shanghai", "Asia/Kolkata", "UTC"];
const inZone = (zone, read) => { vi.stubEnv("TZ", zone); return read(); };

afterEach(() => vi.unstubAllEnvs());

describe("a day", () => {
  it("is the one a Date is on here, whatever day it is in UTC", () => {
    const at = new Date("2026-12-31T01:00:00Z");
    expect(ZONES.map((zone) => inZone(zone, () => isoDay(at)))).toEqual(["2026-12-30", "2026-12-31", "2026-12-31", "2026-12-31"]);
    expect(isoDay(new Date(2026, 0, 1))).toBe("2026-01-01");
  });

  it("stays the same day through the hours a clock change skips or repeats", () => {
    inZone(CALIFORNIA, () => {
      expect([0, 2, 3, 23].map((hour) => isoDay(new Date(2026, 2, 8, hour, 30)))).toEqual(Array(4).fill("2026-03-08"));
      expect(["2026-11-01T08:30:00Z", "2026-11-01T09:30:00Z"].map((at) => isoDay(new Date(at)))).toEqual(Array(2).fill("2026-11-01"));
    });
  });

  it("so many days ago is counted on the calendar here, across a change of the clocks, a month and a year", () => {
    const at = new Date("2026-03-12T07:30:00Z"); // half past midnight in California, a week in which its clocks went ahead
    expect(ZONES.map((zone) => inZone(zone, () => dayBefore(7, at)))).toEqual(["2026-03-05", "2026-03-05", "2026-03-05", "2026-03-05"]);
    expect(ZONES.map((zone) => inZone(zone, () => dayBefore(1, new Date("2027-01-01T03:00:00Z")))))
      .toEqual(["2026-12-30", "2026-12-31", "2026-12-31", "2026-12-31"]);
    expect(inZone("UTC", () => dayBefore(365, at))).toBe("2025-03-12");
    // Four digits to the year, or it sorts after every photo's.
    expect(inZone("UTC", () => dayBefore(400_000, at))).toBe("0931-01-12");
    // Kiritimati had no December 31 in 1994, but a camera there may have.
    expect(inZone("Pacific/Kiritimati", () => dayBefore(11_687, new Date("2026-12-30T00:00:00Z")))).toBe("1994-12-31");
  });

  it("ends a month: 28, 29, 30 or 31, and December in its own year", () => {
    expect(["2026-02", "2024-02", "2026-11", "2026-03", "2026-12"].map(lastDayOfMonth))
      .toEqual(["2026-02-28", "2024-02-29", "2026-11-30", "2026-03-31", "2026-12-31"]);
    // Kiritimati went over the date line that night, and never had a 31st.
    inZone("Pacific/Kiritimati", () => expect(lastDayOfMonth("1994-12")).toBe("1994-12-31"));
  });
});

describe("a stored time", () => {
  const read = (value, options) => parseStamp(value, options)?.toISOString() ?? null;

  it("is UTC when the catalog stamped it, in any zone and any form it has without one", () => {
    for (const zone of ZONES) {
      inZone(zone, () => {
        expect(["2026-12-31 01:00:00", "2026-12-31T01:00:00", "2026-12-31 01:00", " 2026-12-31 01:00:00 "].map((value) => read(value, utc)))
          .toEqual(Array(4).fill("2026-12-31T01:00:00.000Z"));
        expect(read("2026-12-31 01:00:00.123", utc)).toBe("2026-12-31T01:00:00.123Z");
        // An hour California's clock skips is there in UTC.
        expect(read("2026-03-08 02:30:00", utc)).toBe("2026-03-08T02:30:00.000Z");
      });
    }
  });

  it("is the camera's clock when a photo has it: the same hour in any zone", () => {
    for (const zone of ZONES) {
      inZone(zone, () => {
        for (const value of ["2025-03-02T10:00:00", "2025-03-02 10:00:00"]) {
          const date = parseStamp(value);
          expect([isoDay(date), date.getHours(), date.getMinutes()]).toEqual(["2025-03-02", 10, 0]);
        }
      });
    }
  });

  it("keeps the zone it says, read either way", () => {
    for (const zone of ZONES) {
      inZone(zone, () => {
        for (const options of [undefined, utc]) {
          expect(["2026-12-31T01:00:00Z", "2026-12-31T01:00:00.123456+00:00", "2026-12-31T01:00:00-08:00"].map((value) => read(value, options)))
            .toEqual(["2026-12-31T01:00:00.000Z", "2026-12-31T01:00:00.123Z", "2026-12-31T09:00:00.000Z"]);
        }
      });
    }
  });

  it("is none when it is empty or no time", () => {
    for (const value of [null, undefined, "", "  ", "not a date", "2025:03:02 10:00:00"]) {
      expect([parseStamp(value), parseStamp(value, utc)]).toEqual([null, null]);
    }
  });
});
