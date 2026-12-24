// The strip of templates shows the one that is on: it opens there, and goes there when another
// is put on or the user's own come in before it, by as little as shows the whole cell. Else
// where the user scrolled it to is theirs.

import { describe, expect, it, vi } from "vitest";
import { effectHost } from "../../../../testing/effectHost";
import { elementsOf } from "../../../../testing/hookHost";
import { FRAME_TEMPLATES } from "../../frameTemplates";
import TemplateSection from "./TemplateSection";

vi.mock("react", async (original) => ({ ...(await original()), ...(await import("../../../../testing/effectHost")).hooks }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key }) }));

const MINE = { id: "user:1", kind: "layers", name: "Mine", version: 1 };
const [CELL, GAP, WIDTH] = [80, 6, 268];
const at = (index) => index * (CELL + GAP);

/** The section with its strip as the page would have it: its cells in a row, 100 px from the
 *  window's left; the strip's ref called as React calls one, when it is another. */
function strip(props) {
  const host = effectHost(TemplateSection, { templates: FRAME_TEMPLATES, ...props });
  let element = null;
  let ref = null;
  const attach = () => {
    const shown = elementsOf(host.result).find((el) => el.props.className?.includes("overflow-x-auto"));
    if (!shown) {
      ref?.(null);
      element = ref = null;
      return;
    }
    element ??= {
      scrollLeft: 0,
      getBoundingClientRect: () => ({ left: 100, right: 100 + WIDTH }),
      get children() {
        return host.props.templates.map((_, index) => ({
          getBoundingClientRect: () => ({ left: 100 + at(index) - element.scrollLeft, right: 100 + at(index) + CELL - element.scrollLeft }),
        }));
      },
    };
    if (ref === shown.props.ref) return;
    ref?.(null);
    ref = shown.props.ref;
    ref(element);
  };
  attach();
  return {
    render(patch) { host.render(patch); attach(); },
    toggle() { elementsOf(host.result).find((el) => /^border\.(expand|collapse)$/.test(el.props.title)).props.onClick(); attach(); },
    get scrollLeft() { return element?.scrollLeft; },
    scrollTo(left) { element.scrollLeft = left; },
  };
}

describe("the strip of templates", () => {
  // Its right edge on the strip's.
  const shownFromLeft = (index) => at(index) + CELL - WIDTH;

  it("opens at the one that is on, and at its start where that is in view or none is", () => {
    expect(strip({ current: FRAME_TEMPLATES[12].id }).scrollLeft).toBe(shownFromLeft(12));
    for (const current of [FRAME_TEMPLATES[2].id, null]) expect(strip({ current }).scrollLeft).toBe(0);
  });

  it("goes to another that is put on, whichever side of the view it is, and stays for one in view", () => {
    const view = strip({ current: FRAME_TEMPLATES[12].id });
    view.render({ current: FRAME_TEMPLATES[11].id });
    expect(view.scrollLeft).toBe(shownFromLeft(12));
    view.render({ current: FRAME_TEMPLATES[4].id });
    expect(view.scrollLeft).toBe(at(4));
  });

  it("follows the one that is on as the user's own come in before it", () => {
    const view = strip({ current: FRAME_TEMPLATES[5].id });
    view.render({ templates: [MINE, ...FRAME_TEMPLATES] });
    expect(view.scrollLeft).toBe(shownFromLeft(6));
  });

  it("stays where the user scrolled it while nothing else is put on, and opens at it again after the grid", () => {
    const view = strip({ current: FRAME_TEMPLATES[12].id });
    view.scrollTo(0);
    view.render({ thumbs: new Map(), changed: 1 });
    expect(view.scrollLeft).toBe(0);
    view.toggle();
    expect(view.scrollLeft).toBeUndefined();
    view.toggle();
    expect(view.scrollLeft).toBe(shownFromLeft(12));
  });
});
