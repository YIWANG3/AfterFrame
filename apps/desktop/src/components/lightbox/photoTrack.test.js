import { describe, expect, it } from "vitest";
import { drawnSlots, indexAt, isSettled, settleTrack, startTrack, stepTrack } from "./photoTrack";

const items = Array.from({ length: 60 }, (_, i) => ({ asset_id: `p${i}` }));
const open = (index) => startTrack({ item: items[index], index, photo: true });
const to = (track, index, how = {}) => stepTrack(track, { item: items[index], index, photo: true, slide: true, ...how });
const pages = (slots) => slots.map(({ page, item }) => `${page}:${item.asset_id}`);

describe("the lightbox's photos side by side", () => {
  it("has the photos before and after the one shown, where there are any", () => {
    expect(pages(drawnSlots(open(5), items))).toEqual(["-1:p4", "0:p5", "1:p6"]);
    expect(pages(drawnSlots(open(0), items))).toEqual(["0:p0", "1:p1"]);
    expect(pages(drawnSlots(open(59), items))).toEqual(["-1:p58", "0:p59"]);
  });

  it("turns one page whichever photo is next, and the ring goes all the way", () => {
    const far = to(open(5), 25);
    expect(far).toMatchObject({ id: "p25", page: 1, still: false, stepped: true });
    expect(pages(drawnSlots(far, items))).toEqual(["0:p5", "1:p25", "2:p26"]);
    expect([0, 0.5, 1, 2].map((x) => indexAt(far, x))).toEqual([5, 15, 25, 26]);
    // A drag from here brings in the photo before it, not the one it came from.
    expect(isSettled(far)).toBe(false);
    expect(pages(drawnSlots(settleTrack(far), items))).toEqual(["0:p24", "1:p25", "2:p26"]);
  });

  it("turning back half-way finds the photo where it was", () => {
    const back = to(to(open(5), 6), 5);
    expect(back.page).toBe(0);
    expect(pages(drawnSlots(back, items))).toEqual(["-1:p4", "0:p5", "1:p6"]);
    expect(isSettled(back)).toBe(true);
  });

  it("keeps no more than the last few under a held key", () => {
    let track = open(0);
    for (let i = 1; i <= 10; i++) track = to(track, i);
    expect(pages(track.slots)).toEqual(["7:p7", "8:p8", "9:p9", "10:p10"]);
  });

  it("changes in place next to a video, from a zoomed photo and when the photo has gone from the list", () => {
    expect(to(open(5), 6, { slide: false }).still).toBe(true);
    const video = to(open(5), 6, { photo: false });
    expect(video.still).toBe(true);
    expect(to(video, 7).still).toBe(true);
    const gone = stepTrack(open(5), { item: items[6], index: 5, photo: true, slide: true });
    expect(gone).toMatchObject({ id: "p6", page: 0, still: true });
  });

  it("stays on its photo when the list grows before it", () => {
    const later = stepTrack(to(open(5), 6), { item: items[6], index: 9, photo: true, slide: true });
    expect(later).toMatchObject({ id: "p6", page: 1, index: 9 });
    expect(later.slots.map((slot) => slot.index)).toEqual([8, 9]);
  });
});
