// Moves the lightbox's strip of photos: a step slides it one page, a mouse
// drag or two fingers on a trackpad move it by hand, and whatever is under way
// can be taken over at any point. It writes to the elements itself, a frame at
// a time, and React only hears of the photo it comes to.

import { Spring, reducedMotion } from "../../utils/spring";
import { REACH, indexAt } from "./photoTrack";
import { FLICK, FLICK_MIN, SWIPE_SHARE } from "./touchGesture";

const GAP = 32;
// What there is of a pull past the first or the last photo.
const RESISTANCE = 0.3;
// The push at the end of the list, in pages a second.
const BUMP = 4;
export const DRAG_SLOP = 5;
// Held still this long before it was let go: no speed left.
const STILL_MS = 80;
// A swipe whose end nobody tells turns the page this far along; left alone,
// less will do.
const SWIPE_FAR = 0.3;
const SWIPE_LET_GO = 0.16;
const SWIPE_IDLE_MS = 90;
// Wheel events further apart than this are two gestures.
const WHEEL_GAP_MS = 120;
// How long a page turned by hand waits for the photo to be shown.
const UNCLAIMED_MS = 400;

export default class StripMotion {
  pos = new Spring(0);
  track = null;
  // Set by the hook: { track, box, stack, viewport, canGo, onStep, onRest, waiting }.
  now = null;
  hand = null;
  wheel = { axis: null, at: 0, base: null, lock: 0, timer: 0, v: 0 };
  frame = 0;
  last = 0;
  claim = 0;
  way = 1;
  listeners = new Set();

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(what) {
    for (const listener of this.listeners) listener(what);
  }

  get moving() {
    return Boolean(this.frame) || Boolean(this.hand?.on) || this.wheel.base !== null;
  }

  get index() {
    return this.track ? indexAt(this.track, this.pos.x) : 0;
  }

  // How much of the way there is left, 1 to 0. By hand there is no end to it yet.
  get left() {
    if (!this.way || this.hand?.on || this.wheel.base !== null) return 1;
    return Math.min(1, Math.abs(this.pos.t - this.pos.x) / this.way);
  }

  // The photo shown is another one (React has drawn it).
  arrive(track) {
    const { pos } = this;
    const before = this.track;
    this.track = track;
    clearTimeout(this.claim);
    if (!before || !track || document.hidden || reducedMotion()) {
      this.hand = null;
      this.endSwipe();
      pos.set(track?.page ?? 0);
      this.way = 1;
      this.stop();
      this.emit("start");
      this.paint();
      return;
    }
    if (before.page !== track.page) {
      // Another way than the hand was going: the hand lets go.
      if (this.hand?.on || this.wheel.base !== null) { this.hand = null; this.endSwipe(); }
      pos.t = track.page;
      if (Math.abs(pos.t - pos.x) > REACH) pos.x = pos.t - Math.sign(pos.t - pos.x) * REACH;
      this.go();
    }
    this.paint();
  }

  // Towards pos.t, from where it is and as fast as it is going.
  go() {
    this.way = Math.abs(this.pos.t - this.pos.x);
    this.emit("start");
    if (document.hidden || reducedMotion()) {
      this.pos.set(this.pos.t);
      this.paint();
      this.rest();
      return;
    }
    if (this.frame) return;
    this.last = performance.now();
    this.frame = requestAnimationFrame(this.tick);
  }

  tick = (time) => {
    this.frame = 0;
    // A late frame moves it on by no more than a couple of good ones.
    const dt = Math.min(Math.max(time - this.last, 1), 25) / 1000;
    this.last = time;
    this.pos.step(dt);
    const busy = this.pos.busy;
    if (busy) this.frame = requestAnimationFrame(this.tick);
    this.paint();
    if (!busy) this.rest();
  };

  stop() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  rest() {
    // Turned by hand to a photo that was then not shown: back.
    if (this.track && this.pos.t !== this.track.page) {
      clearTimeout(this.claim);
      this.claim = setTimeout(() => {
        if (!this.track || this.pos.t === this.track.page) return;
        this.pos.t = this.track.page;
        this.go();
      }, UNCLAIMED_MS);
      return;
    }
    this.now?.onRest();
  }

  // At once to where it is going: the photo is about to fly back to its card.
  finish() {
    this.hand = null;
    this.endSwipe();
    clearTimeout(this.claim);
    this.stop();
    if (!this.track) return;
    this.pos.set(this.track.page);
    this.paint();
  }

  paint() {
    const { track, pos, now } = this;
    if (track && now) {
      const { box, stack, waiting } = now;
      const shift = (away) => `calc(${away * 100}% + ${away * GAP}px)`;
      const away = track.page - pos.x;
      if (stack) stack.style.translate = track.still || !away ? "" : `${shift(away)} 0`;
      for (const slot of box?.children ?? []) {
        const page = Number(slot.dataset.page);
        const on = !track.still && Math.abs(page - pos.x) < 1 && (page !== track.page || waiting);
        slot.style.visibility = on ? "visible" : "hidden";
        if (on) slot.style.transform = `translateX(${shift(page - pos.x)})`;
      }
    }
    this.emit("frame");
  }

  // The end of the list: it gives a little and comes back.
  bump(way) {
    if (!this.track || this.hand?.on || this.wheel.base !== null || reducedMotion()) return;
    // A photo that came without a slide is still the only one drawn.
    if (this.track.still) this.track = { ...this.track, still: false };
    this.pos.v = way * BUMP;
    this.go();
  }

  // Past the first photo or the last it follows less and less willingly.
  held(x) {
    const { page } = this.track;
    const { canGo } = this.now;
    const over = x - page;
    return over && !canGo(Math.sign(over)) ? page + over * RESISTANCE : x;
  }

  width() {
    return (this.now.viewport?.clientWidth || window.innerWidth) + GAP;
  }

  take() {
    clearTimeout(this.claim);
    this.stop();
    if (this.track.still) {
      this.track = { ...this.track, still: false };
      this.pos.set(this.track.page);
    }
    this.emit("start");
  }

  // Let go at v pixels a second.
  release(v, width) {
    const { pos } = this;
    const by = pos.x - this.track.page;
    pos.v = v / width;
    let way = Math.abs(by) > SWIPE_SHARE ? Math.sign(by) : 0;
    // A flick turns the page however short it was. One the other way takes it back.
    if (Math.abs(v) > FLICK * 1000 && Math.abs(by * width) > FLICK_MIN) way = Math.sign(v) === Math.sign(by) ? Math.sign(by) : 0;
    this.turn(way);
  }

  // Let go, to turn a page `way` or to come back.
  turn(way) {
    const { page } = this.track;
    const step = way && this.now.canGo(way) ? way : 0;
    this.pos.t = page + step;
    this.go();
    if (step) this.now.onStep(step);
  }

  down(event) {
    if (!this.track) return;
    this.endSwipe();
    this.hand = { id: event.pointerId, x: event.clientX, at: event.clientX, time: event.timeStamp, v: 0, on: false };
  }

  // Whether the strip has the pointer.
  move(event) {
    const { hand, pos } = this;
    if (!hand || hand.id !== event.pointerId) return false;
    const dx = event.clientX - hand.x;
    if (!hand.on) {
      if (Math.abs(dx) < DRAG_SLOP) return false;
      hand.on = true;
      hand.width = this.width();
      hand.x = event.clientX;
      this.now.viewport.setPointerCapture(event.pointerId);
      this.now.viewport.style.cursor = "grabbing";
      this.take();
      hand.from = pos.x;
      return true;
    }
    const dt = event.timeStamp - hand.time;
    if (dt > 0) hand.v += (((event.clientX - hand.at) / dt) * 1000 - hand.v) * 0.6;
    hand.at = event.clientX;
    hand.time = event.timeStamp;
    pos.set(this.held(hand.from - dx / hand.width));
    this.paint();
    return true;
  }

  up(event) {
    const { hand } = this;
    if (!hand || hand.id !== event.pointerId) return;
    this.hand = null;
    if (!hand.on) return;
    const { viewport } = this.now;
    viewport.style.cursor = "";
    if (viewport.hasPointerCapture(event.pointerId)) viewport.releasePointerCapture(event.pointerId);
    if (event.type === "pointercancel") this.turn(0);
    else this.release(event.timeStamp - hand.time > STILL_MS ? 0 : -hand.v, hand.width);
  }

  endSwipe() {
    clearTimeout(this.wheel.timer);
    this.wheel.base = null;
  }

  // Takes the strip for two fingers, unless they have it.
  startSwipe() {
    const { wheel } = this;
    if (wheel.base !== null) return;
    wheel.base = this.track.page;
    wheel.width = this.width();
    this.take();
    wheel.x = this.pos.x;
    wheel.v = 0;
  }

  // Two fingers on a Mac's trackpad took the photos dx pixels along. When they
  // lift is told (useTrackpadSwipe.js), so until then they have them.
  carry(dx, time) {
    if (!this.track) return;
    const { wheel, pos } = this;
    const fresh = wheel.base === null;
    this.startSwipe();
    const dt = time - wheel.at;
    if (!fresh && dt > 0) wheel.v += ((dx / dt) * 1000 - wheel.v) * 0.6;
    wheel.at = time;
    wheel.x -= dx / wheel.width;
    pos.set(this.held(wheel.x));
    this.paint();
  }

  // They have lifted, or something else took over from them.
  letGo(time, cancelled) {
    const { wheel } = this;
    if (wheel.base === null || !this.track) return;
    this.endSwipe();
    if (cancelled) this.turn(0);
    else this.release(time - wheel.at > STILL_MS ? 0 : -wheel.v, wheel.width);
  }

  // Two fingers going sideways where nobody tells when they lift: Windows and
  // the web. Whether the wheel event was theirs.
  swipe(event) {
    const { wheel, pos } = this;
    const far = Math.abs(event.deltaX);
    const fresh = event.timeStamp - wheel.at > WHEEL_GAP_MS;
    wheel.at = event.timeStamp;
    // Which way a gesture goes is settled by how it starts.
    if (fresh) { wheel.axis = far > Math.abs(event.deltaY) ? "x" : "y"; wheel.lock = 0; }
    if (wheel.axis !== "x" || !this.track) return false;
    if (wheel.lock) {
      // The momentum after a page is turned is not another swipe.
      if (far <= wheel.lock * 1.5 + 6) { wheel.lock = far; return true; }
      wheel.lock = 0;
    }
    if (!event.deltaX) return true;
    this.startSwipe();
    wheel.x += event.deltaX / wheel.width;
    pos.set(this.held(wheel.x));
    this.paint();
    const settle = (least) => {
      const by = pos.x - wheel.base;
      this.endSwipe();
      this.turn(Math.abs(by) > least ? Math.sign(by) : 0);
    };
    clearTimeout(wheel.timer);
    if (Math.abs(pos.x - wheel.base) > SWIPE_FAR) {
      wheel.lock = far;
      settle(SWIPE_FAR);
    } else wheel.timer = setTimeout(() => settle(SWIPE_LET_GO), SWIPE_IDLE_MS);
    return true;
  }
}
