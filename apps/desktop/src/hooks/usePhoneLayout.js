// Small screens and fingers, for the try page (web.html says so). Anywhere else
// (the desktop app, the site's demos) every answer is false and nothing is
// listened to.
//
//  compact  one pane at a time: the gallery fills the window, the sidebar is a
//           drawer, the inspector is left to the lightbox's details
//  touch    fingers, no hover: a tap opens a photo, the lightbox goes by
//           gestures and its controls don't wait for a hovering pointer
//  phone    both: no editor, which needs the room and the pointer
//  sheet    and too narrow for the lightbox's details beside the photo: they come
//           up from the bottom
//
// <html> carries data-compact and data-touch for index.css.

import { useLayoutEffect, useSyncExternalStore } from "react";
import api from "../api";

const COMPACT = "(max-width: 900px), (max-height: 500px) and (pointer: coarse)";
const TOUCH = "(hover: none) and (pointer: coarse)";
const SHEET = "(max-width: 640px)";

const ON = Boolean(api.capabilities.web) && document.documentElement.hasAttribute("data-phone-layout");

function useMedia(query) {
  return useSyncExternalStore(
    (changed) => {
      if (!query) return () => {};
      const list = window.matchMedia(query);
      list.addEventListener("change", changed);
      return () => list.removeEventListener("change", changed);
    },
    () => Boolean(query) && window.matchMedia(query).matches,
  );
}

export default function usePhoneLayout() {
  const compact = useMedia(ON ? COMPACT : null);
  const touch = useMedia(ON ? TOUCH : null);
  const sheet = useMedia(ON ? SHEET : null);
  return { compact, touch, phone: compact && touch, sheet: sheet && touch };
}

function mark(compact, touch) {
  const root = document.documentElement;
  root.toggleAttribute("data-compact", compact);
  root.toggleAttribute("data-touch", touch);
}

// Before the first render too: the drawer starts closed, it does not slide shut.
if (ON) mark(window.matchMedia(COMPACT).matches, window.matchMedia(TOUCH).matches);

export function usePhoneLayoutAttributes({ compact, touch }) {
  useLayoutEffect(() => mark(compact, touch), [compact, touch]);
}
