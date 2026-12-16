import { describe, expect, it } from "vitest";
import { cardFrame } from "./photoMotion";

describe("lightbox card geometry", () => {
  const stage = { left: 40, top: 20, width: 800, height: 600 };
  const photo = { left: 240, top: 20, width: 400, height: 600 };
  const card = { left: 90, top: 120, width: 200, height: 150 };

  it("centres and crops a portrait in a landscape cover without changing its proportions", () => {
    const [start, end] = cardFrame(stage, photo, card, "cover", 10);
    expect(start.transform).toBe("translate(-50px, 25px) scale(0.5)");
    expect(start.clipPath).toBe("inset(150px 200px 150px 200px round 20px)");
    expect(end.clipPath).toBe("inset(0px 200px 0px 200px round 0px)");
  });

  it("contained images travel from the drawn photo inside a wider cell", () => {
    const [start] = cardFrame(stage, photo, card, "contain", 10);
    expect(start.transform).toBe("translate(50px, 100px) scale(0.25)");
    expect(start.clipPath).toBe("inset(0px 200px 0px 200px round 40px)");
  });

  it("accounts for panning past an edge and does not round square tiles", () => {
    const zoom = { left: -160, top: -280, width: 800, height: 1200 };
    const [start, end] = cardFrame(stage, zoom, card, "cover", 0);
    expect(start.transform).toBe("translate(100px, 100px) scale(0.25)");
    expect(end.clipPath).toBe("inset(-300px 200px -300px -200px round 0px)");
  });

  it("does not scale a missing or unmeasured photo", () => {
    expect(cardFrame(stage, { ...photo, height: 0 }, card, "cover", 10)).toBeNull();
    expect(cardFrame(stage, photo, { ...card, width: 0 }, "contain", 0)).toBeNull();
  });
});
