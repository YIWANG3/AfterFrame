// The page the insert bar's Sticker opens: the library, whose stickers are picked.

import { expect, it, vi } from "vitest";
import { elementsOf, hookHost } from "../../../src/testing/hookHost";
import StickerLibrary from "./StickerLibrary";
import StickersPage from "./StickersPage";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));
vi.mock("../../../src/api", () => ({ default: {} }));

it("has the library, whose stickers are picked, and Escape in its search goes back", () => {
  const [onPick, onBack] = [vi.fn(), vi.fn()];
  const [library, ...more] = elementsOf(hookHost(StickersPage, { onPick, onBack }).tree).filter((el) => typeof el.type !== "string");
  expect([library.type, more]).toEqual([StickerLibrary, []]);
  expect(library.props).toEqual({ onPick, onEscape: onBack });
});
