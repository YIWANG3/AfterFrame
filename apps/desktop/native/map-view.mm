// Apple's map behind the page: an MKMapView under the web contents, seen
// through a hole the page leaves in its own background (src/components/map/
// appleBase.js). The page's MapLibre map stays on top, transparent: it has the
// photos, the gestures and the camera, and this view only follows that camera.
// Both draw Web Mercator, so the two line up to the pixel once a move settles.
//
// MapKit's flat map never shows more than half the world across. A wider view is
// put together from three, side by side (onlineBase.js, appleParts). They are
// there at every zoom, under the one that shows the rest, and come over it.
//
// Free for a native app and without a key. Everything here is called on the
// main thread (Electron's main process).
#import <AppKit/AppKit.h>
#import <MapKit/MapKit.h>
#import <QuartzCore/QuartzCore.h>
#include <node_api.h>
#include <cmath>
#include <cstring>
#include <string>

// Shown for the moment the page and this view disagree about where the map is
// (a live resize): wider than the hole by this much, in place of the desktop,
// which a transparent window would show there.
static const CGFloat kBacking = 160;
// Every map has Apple's mark and its Legal link in the bottom left corner. Of
// several side by side one shows them; the others reach this much further down,
// under the page, and theirs is there.
static const CGFloat kMark = 40;

// How long a view may wait for its picture, from the last move of the camera,
// before the page has its own map back over it. Apple's comes in 0.2 to 0.5 s.
static const NSTimeInterval kPatience = 0.4;
// MapKit says nothing when all it needs was there already: this long after the
// last move with nothing on its way, the view has its picture.
static const NSTimeInterval kQuiet = 0.3;

// MapKit stops drawing and loading 5 s after macOS says that the window can't
// be seen, and drops its picture: an empty grid is left. It has stayed so for a
// minute with the window in front of its user. So a map that is shown goes on,
// whatever macOS says; it draws only when something changes, so that costs a
// covered window next to nothing. Not in MapKit's headers: where there is no
// such method, the page's own map takes the grid's place (kPatience).
@interface MKMapView (AFAwake)
- (void)setContinueToRenderWhenOccluded:(BOOL)on;
@end

@interface AFMapView : MKMapView
@property(nonatomic) BOOL drawn;
@property(nonatomic) MKMapRect asked;
// What it last had a complete picture of, in this style.
@property(nonatomic) MKMapRect pictured;
@property(nonatomic) BOOL loading;
// Its last leap, or change of style, has had no picture yet; something came.
@property(nonatomic) BOOL leapt;
@property(nonatomic) BOOL arrived;
@end
@implementation AFMapView
// The page owns the pointer.
- (NSView *)hitTest:(NSPoint)point { return nil; }
// The title bar's inset must not move the camera's centre.
- (NSEdgeInsets)safeAreaInsets { return NSEdgeInsetsZero; }
@end

@interface AFMapBacking : NSView
@end
@implementation AFMapBacking
- (BOOL)isFlipped { return YES; }
- (NSView *)hitTest:(NSPoint)point { return nil; }
@end

@interface AFMapSession : NSObject <MKMapViewDelegate>
@property(nonatomic, strong) AFMapBacking *backing;
// The first shows up to half the world, the others are its three parts.
@property(nonatomic, strong) NSArray<AFMapView *> *maps;
// What is seen, left to right, and which of them has the mark.
@property(nonatomic, strong) NSArray<AFMapView *> *seen;
@property(nonatomic, weak) AFMapView *marked;
@property(nonatomic) CGFloat height;
@property(nonatomic) BOOL drawn;
@property(nonatomic) BOOL satellite;
@property(nonatomic) BOOL dark;
@property(nonatomic) BOOL styled;
@property(nonatomic) BOOL awake;
// The page was told that there is nothing to show here yet.
@property(nonatomic) BOOL waiting;
@end

static NSMutableDictionary<NSNumber *, AFMapSession *> *sessions;
// Closed maps, for the next one to open: a map is never let go of. MapKit's
// engine crashes in Electron when the last of its users goes (macOS 26.6, an
// MKMapSnapshotter: VectorKit's ~TileGroupNotificationManager releases a
// pointer nobody set), and that would take the whole app with it.
static NSMutableArray<AFMapSession *> *spare;
static uint32_t nextID = 0;
static napi_env theEnv = nullptr;
static napi_ref listener = nullptr;

static void tell(AFMapSession *session, const char *what) {
  if (!listener || !theEnv) return;
  NSNumber *key = [sessions allKeysForObject:session].firstObject;
  if (!key) return;
  napi_handle_scope scope;
  if (napi_open_handle_scope(theEnv, &scope) != napi_ok) return;
  napi_value fn, global, args[2];
  napi_get_reference_value(theEnv, listener, &fn);
  napi_get_global(theEnv, &global);
  napi_create_uint32(theEnv, key.unsignedIntValue, &args[0]);
  napi_create_string_utf8(theEnv, what, NAPI_AUTO_LENGTH, &args[1]);
  napi_make_callback(theEnv, nullptr, global, fn, 2, args, nullptr);
  napi_close_handle_scope(theEnv, scope);
}

// What is seen lies over the rest, once it has something to show.
static void stack(AFMapSession *s) {
  [CATransaction begin]; [CATransaction setDisableActions:YES];
  for (AFMapView *map in s.maps) {
    CGFloat level = map == s.maps.firstObject ? 0 : [s.seen containsObject:map] && map.drawn ? 1 : -1;
    if (map.layer.zPosition != level) map.layer.zPosition = level;
  }
  [CATransaction commit];
}

static BOOL canStayAwake() { return [MKMapView instancesRespondToSelector:@selector(setContinueToRenderWhenOccluded:)]; }

static double area(MKMapRect rect) { return MKMapRectIsNull(rect) ? 0 : rect.size.width * rect.size.height; }

// Whether most of what is seen has a picture, of this place and in this style.
// Closer in, the picture from further out does until the sharp one is there.
static BOOL hasPicture(AFMapSession *s) {
  double all = 0, there = 0;
  for (AFMapView *map in s.seen) {
    all += area(map.asked);
    if (map.drawn) there += area(MKMapRectIntersection(map.asked, map.pictured));
  }
  return there >= all / 2;
}

// MapKit may have dropped its pictures and stopped.
static BOOL isAsleep(AFMapSession *s) {
  NSWindow *window = s.backing.window;
  return !canStayAwake() && window && !(window.occlusionState & NSWindowOcclusionStateVisible);
}

// Whether it went on, however far, from what it had a picture of.
static BOOL movedOn(AFMapSession *s) { return [s.seen containsObject:s.maps.firstObject] && !s.maps.firstObject.leapt; }

static BOOL isLoading(AFMapSession *s) {
  for (AFMapView *map in s.seen) if (map.loading) return YES;
  return NO;
}

@implementation AFMapSession
- (void)mapViewDidFinishRenderingMap:(MKMapView *)view fullyRendered:(BOOL)full {
  if (!full) return;
  AFMapView *map = (AFMapView *)view;
  map.drawn = YES;
  [self picture:map];
  stack(self);
  for (AFMapView *each in self.seen) if (!each.drawn) return;
  self.drawn = YES;
  if (!hasPicture(self)) return;
  [self settle];
  tell(self, "drawn");
}
- (void)mapViewWillStartLoadingMap:(MKMapView *)view {
  ((AFMapView *)view).loading = YES;
  if (self.drawn && !self.waiting && !hasPicture(self)) [self after:kPatience do:@selector(lose)];
}
- (void)mapViewDidFinishLoadingMap:(MKMapView *)view {
  ((AFMapView *)view).loading = NO; ((AFMapView *)view).arrived = YES;
  if (self.drawn) [self after:kQuiet do:@selector(quiet)];
}
// The parts show the world from so far out that what they have loaded once is
// enough for all of it.
- (void)picture:(AFMapView *)map {
  map.pictured = map == self.maps.firstObject ? map.asked : MKMapRectWorld;
  map.leapt = NO;
}
- (void)after:(NSTimeInterval)delay do:(SEL)what {
  [NSObject cancelPreviousPerformRequestsWithTarget:self selector:what object:nil];
  [self performSelector:what withObject:nil afterDelay:delay inModes:@[NSRunLoopCommonModes]];
}
- (void)settle {
  self.waiting = NO;
  [NSObject cancelPreviousPerformRequestsWithTarget:self];
}
// After every move: the waits start again with each.
- (void)expect {
  if (!self.drawn) return;   // the page's own map is still up
  [self after:kQuiet do:@selector(quiet)];
  if (!hasPicture(self) || isAsleep(self)) {
    if (!self.waiting) [self after:kPatience do:@selector(lose)];
  } else if (self.waiting) {
    // Back where there is a picture. Not from inside the page's own call.
    [self settle];
    dispatch_async(dispatch_get_main_queue(), ^{ if (!self.waiting) tell(self, "drawn"); });
  }
}
- (void)lose {
  if (self.waiting || self.backing.hidden) return;
  // Nothing on its way after an ordinary move: all of it was there already.
  if (!isAsleep(self) && (hasPicture(self) || (movedOn(self) && !isLoading(self)))) return;
  self.waiting = YES;
  tell(self, "waiting");
}
- (void)quiet {
  if (isLoading(self) || isAsleep(self)) return;
  if (movedOn(self)) [self picture:self.maps.firstObject];
  if (!self.waiting) return;
  for (AFMapView *map in self.seen) if (map.arrived) [self picture:map];
  if (!hasPicture(self)) return;
  [self settle];
  tell(self, "drawn");
}
- (void)mapViewDidFailLoadingMap:(MKMapView *)view withError:(NSError *)error { tell(self, "failed"); }
@end

static napi_value property(napi_env env, napi_value obj, const char *key) {
  napi_value value; napi_get_named_property(env, obj, key, &value); return value;
}
static double number(napi_env env, napi_value obj, const char *key) {
  double result = 0; napi_get_value_double(env, property(env, obj, key), &result);
  return std::isfinite(result) ? result : 0;
}
static bool flag(napi_env env, napi_value obj, const char *key) {
  bool result = false; napi_get_value_bool(env, property(env, obj, key), &result); return result;
}
static void setNumber(napi_env env, napi_value obj, const char *key, double n) {
  napi_value value; napi_create_double(env, std::isfinite(n) ? n : 0, &value);
  napi_set_named_property(env, obj, key, value);
}
static void setBool(napi_env env, napi_value obj, const char *key, bool b) {
  napi_value value; napi_get_boolean(env, b, &value); napi_set_named_property(env, obj, key, value);
}
static napi_value argument(napi_env env, napi_callback_info info) {
  size_t count = 1; napi_value arg;
  napi_get_cb_info(env, info, &count, &arg, nullptr, nullptr); return arg;
}
static napi_value empty(napi_env env) { napi_value v; napi_get_null(env, &v); return v; }
static AFMapSession *find(napi_env env, napi_value arg) {
  return sessions[@((uint32_t)number(env, arg, "id"))];
}

static void style(AFMapView *map, BOOL dark, BOOL satellite) {
  map.appearance = [NSAppearance appearanceNamed:dark ? NSAppearanceNameDarkAqua : NSAppearanceNameAqua];
  if (@available(macOS 13.0, *)) {
    // Flat: the realistic one turns into a globe, which no Mercator map lies on.
    map.preferredConfiguration = satellite
      ? [[MKHybridMapConfiguration alloc] initWithElevationStyle:MKMapElevationStyleFlat]
      : [[MKStandardMapConfiguration alloc] initWithElevationStyle:MKMapElevationStyleFlat];
  } else {
    map.mapType = satellite ? MKMapTypeHybrid : MKMapTypeStandard;
  }
}

static void restyle(AFMapSession *s, BOOL dark, BOOL satellite) {
  if (s.styled && s.dark == dark && s.satellite == satellite) return;
  s.styled = YES; s.dark = dark; s.satellite = satellite;
  CGFloat grey = dark ? 0.16 : 0.95;
  s.backing.layer.backgroundColor = [NSColor colorWithSRGBRed:grey green:grey blue:grey alpha:1].CGColor;
  for (AFMapView *map in s.maps) { style(map, dark, satellite); map.pictured = MKMapRectNull; map.leapt = YES; map.arrived = NO; }
}

static void stayAwake(AFMapSession *s, BOOL awake) {
  if (s.awake == awake || !canStayAwake()) return;
  s.awake = awake;
  for (AFMapView *map in s.maps) [map setContinueToRenderWhenOccluded:awake];
}

static AFMapView *newMap() {
  AFMapView *map = [[AFMapView alloc] initWithFrame:NSMakeRect(0, 0, 400, 300)];
  map.pitchEnabled = NO; map.rotateEnabled = NO;
  map.showsCompass = NO; map.showsZoomControls = NO; map.showsScale = NO;
  map.wantsLayer = YES;
  map.pictured = MKMapRectNull;
  return map;
}

// A map redraws a frame after its size changes, and until then its last picture
// lies in the middle of the new size with grey beside it: lines at the seams all
// through a zoom. Stretched, that picture fills it.
static void stretch(CALayer *layer) {
  if ([layer isKindOfClass:CAMetalLayer.class] && layer.contentsGravity != kCAGravityResize) layer.contentsGravity = kCAGravityResize;
  for (CALayer *each in layer.sublayers) stretch(each);
}

// Shows this part of the world (in worlds) in this frame. Asking again for the
// same to a quarter of a point is not worth a drawing: the parts that wait
// under a city hardly move. Answers whether that is all of it somewhere else.
static BOOL show(AFMapView *map, NSRect frame, double west, double north, double across, double down) {
  const double world = MKMapSizeWorld.width;
  MKMapRect rect = MKMapRectMake(west * world, north * world, across * world, down * world);
  const double near = across * world / frame.size.width / 4;
  MKMapRect was = map.asked;
  if (NSEqualRects(frame, map.frame) && fabs(was.origin.x - rect.origin.x) < near && fabs(was.origin.y - rect.origin.y) < near
      && fabs(was.size.width - rect.size.width) < near && fabs(was.size.height - rect.size.height) < near) return NO;
  if (!NSEqualRects(frame, map.frame)) { map.frame = frame; stretch(map.layer); }
  map.asked = rect;
  [map setVisibleMapRect:rect animated:NO];
  if (MKMapRectIntersectsRect(was, rect)) return NO;
  map.leapt = YES; map.arrived = NO;
  return YES;
}

static napi_value openMap(napi_env env, napi_callback_info info) {
  @autoreleasepool {
    napi_value arg = argument(env, info);
    void *bytes = nullptr; size_t size = 0;
    if (napi_get_buffer_info(env, property(env, arg, "handle"), &bytes, &size) != napi_ok || size != sizeof(void *)) {
      napi_throw_error(env, nullptr, "Invalid native window handle"); return nullptr;
    }
    void *pointer = nullptr; std::memcpy(&pointer, bytes, sizeof(pointer));
    // The handle is supplied only by main, never by renderer IPC.
    NSView *parent = (__bridge NSView *)pointer;
    if (!parent || !parent.window) { napi_throw_error(env, nullptr, "Native window is unavailable"); return nullptr; }
    AFMapSession *s = spare.lastObject;
    if (s) {
      [spare removeLastObject];
    } else {
      s = [AFMapSession new];
      s.backing = [[AFMapBacking alloc] initWithFrame:NSZeroRect];
      s.backing.wantsLayer = YES;
      s.backing.layer.masksToBounds = YES;
      s.maps = @[newMap(), newMap(), newMap(), newMap()];
      for (AFMapView *map in s.maps) [s.backing addSubview:map];
    }
    s.backing.hidden = YES;
    s.drawn = NO;
    s.waiting = NO;
    restyle(s, flag(env, arg, "dark"), flag(env, arg, "satellite"));
    for (AFMapView *map in s.maps) map.delegate = s;
    s.maps.firstObject.drawn = NO;
    s.seen = @[s.maps.firstObject];
    s.marked = s.maps.firstObject;
    stack(s);
    // Under the web contents, as Electron puts a window's vibrancy view.
    [parent addSubview:s.backing positioned:NSWindowBelow relativeTo:nil];
    uint32_t identifier = ++nextID;
    sessions[@(identifier)] = s;
    napi_value out; napi_create_uint32(env, identifier, &out); return out;
  }
}

static napi_value state(napi_env env, AFMapSession *s) {
  napi_value out; napi_create_object(env, &out);
  const double world = MKMapSizeWorld.width;
  AFMapView *first = s.seen.firstObject, *marked = s.marked;
  MKMapRect seen = marked.visibleMapRect;
  double across = 0, width = 0; int over = 0;
  napi_value parts; napi_create_array(env, &parts);
  for (AFMapView *map in s.seen) {
    MKMapRect part = map.visibleMapRect;
    napi_value one; napi_create_object(env, &one);
    setNumber(env, one, "x", map.frame.origin.x - first.frame.origin.x);
    setNumber(env, one, "width", map.frame.size.width);
    setNumber(env, one, "west", part.origin.x / world);
    setNumber(env, one, "north", part.origin.y / world);
    setNumber(env, one, "across", part.size.width / world);
    setBool(env, one, "marked", map == marked);
    setBool(env, one, "drawn", map.drawn);
    napi_set_element(env, parts, over++, one);
    across += part.size.width / world; width += map.frame.size.width;
  }
  napi_set_named_property(env, out, "parts", parts);
  setNumber(env, out, "west", first.visibleMapRect.origin.x / world);
  setNumber(env, out, "north", seen.origin.y / world);
  setNumber(env, out, "across", across);
  setNumber(env, out, "down", seen.size.height / world);
  setNumber(env, out, "width", width);
  setNumber(env, out, "height", s.height);
  NSRect inParent = [first convertRect:first.bounds toView:s.backing.superview];
  setNumber(env, out, "x", inParent.origin.x);
  setNumber(env, out, "y", s.backing.superview.isFlipped ? inParent.origin.y
    : s.backing.superview.bounds.size.height - NSMaxY(inParent));
  setBool(env, out, "drawn", s.drawn);
  setBool(env, out, "pictured", hasPicture(s));
  setBool(env, out, "visible", !s.backing.hidden);
  setBool(env, out, "dark", s.dark);
  setBool(env, out, "satellite", s.satellite);
  return out;
}

// Where the page's map is (points from the window's top left) and what it
// shows: its top left corner and its width in worlds (0..1, Web Mercator).
// `parts`: the three a view of more than half the world (`wide`) is made of.
// Answers with what the maps then show.
static napi_value camera(napi_env env, napi_callback_info info) {
  @autoreleasepool {
    napi_value arg = argument(env, info);
    AFMapSession *s = find(env, arg);
    if (!s) return empty(env);
    NSView *parent = s.backing.superview;
    double x = number(env, arg, "x"), y = number(env, arg, "y");
    double w = number(env, arg, "width"), h = number(env, arg, "height");
    double across = number(env, arg, "across");
    bool shown = flag(env, arg, "visible") && w >= 1 && h >= 1 && across > 0;
    [CATransaction begin]; [CATransaction setDisableActions:YES];
    restyle(s, flag(env, arg, "dark"), flag(env, arg, "satellite"));
    if (w >= 1 && h >= 1 && across > 0) {
      NSSize window = parent.bounds.size;
      double left = fmax(0, x - kBacking), top = fmax(0, y - kBacking);
      double right = fmin(window.width, x + w + kBacking), bottom = fmin(window.height, y + h + kBacking);
      // Not into the window's rounded corners, which the page leaves clear.
      top = fmax(top, fmin(y, 40)); bottom = fmin(bottom, fmax(y + h, window.height - 40));
      NSRect backing = NSMakeRect(left, parent.isFlipped ? top : window.height - bottom, right - left, bottom - top);
      if (!NSEqualRects(backing, s.backing.frame)) s.backing.frame = backing;
      s.height = h;
      const double west = number(env, arg, "west"), north = number(env, arg, "north");
      const double down = across * h / w;
      AFMapView *whole = s.maps.firstObject;
      const bool wide = flag(env, arg, "wide");
      // Under a wide view it waits, as it will be when the view gets closer.
      const double half = fmin(0.5, across), tall = half * h / w;
      // After a leap MapKit at times never begins to load the new place: an empty
      // grid until the next move (one map on its own too, macOS 26.6). Given its
      // style again it always does, and in half the time.
      const BOOL leapt = show(whole, NSMakeRect(x - left, y - top, w, h), west + (across - half) / 2, north + (down - tall) / 2, half, tall);
      if (leapt) style(whole, s.dark, s.satellite);
      napi_value parts = property(env, arg, "parts");
      uint32_t count = 0; napi_get_array_length(env, parts, &count);
      NSMutableArray<AFMapView *> *seen = [NSMutableArray new];
      if (!wide) s.marked = whole;
      // Whole points wide: MapKit places a map of any other width a little off,
      // and two of them meet without a line between.
      auto snap = [&](double at) { return x + (at > w - 0.5 && at < w + 0.5 ? std::ceil(w) : std::round(at)); };
      for (uint32_t i = 0; i < count && i + 1 < s.maps.count; i++) {
        napi_value part; napi_get_element(env, parts, i, &part);
        AFMapView *map = s.maps[i + 1];
        const double from = number(env, part, "x"), size = number(env, part, "width");
        const double points = size / number(env, part, "across");   // of the whole world, here
        const double x0 = snap(from), x1 = fmax(x0 + 1, snap(from + size));
        const double high = fmax(0, fmin(1 - h / points, north + down / 2 - h / points / 2));
        const bool marked = flag(env, part, "marked");
        const double below = marked ? 0 : fmax(0, fmin(kMark, (0.999 - high) * points - h));   // MapKit's world ends there
        show(map, NSMakeRect(x0 - left, y - top, x1 - x0, h + below),
             number(env, part, "west") + (x0 - x - from) / points, high, fmin(0.5, (x1 - x0) / points), (h + below) / points);
        if (!wide || !flag(env, part, "seen")) continue;
        [seen addObject:map];
        if (marked) s.marked = map;
      }
      s.seen = wide ? seen : @[whole];
      stack(s);
    }
    if (s.backing.hidden == shown) s.backing.hidden = !shown;
    [CATransaction commit];
    stayAwake(s, shown);
    if (shown) [s expect];
    return state(env, s);
  }
}

static napi_value readState(napi_env env, napi_callback_info info) {
  @autoreleasepool {
    AFMapSession *s = find(env, argument(env, info));
    return s ? state(env, s) : empty(env);
  }
}

static void stop(AFMapSession *s) {
  for (AFMapView *map in s.maps) { map.delegate = nil; map.loading = NO; }
  [s settle];
  stayAwake(s, NO);
  [s.backing removeFromSuperview];
  [spare addObject:s];
}

static napi_value closeMap(napi_env env, napi_callback_info info) {
  @autoreleasepool {
    napi_value arg = argument(env, info);
    AFMapSession *s = find(env, arg); if (s) stop(s);
    [sessions removeObjectForKey:@((uint32_t)number(env, arg, "id"))];
    return empty(env);
  }
}

// listen(callback): (id, "drawn" | "waiting" | "failed") from the views'
// delegates. "waiting": this place has no picture yet, "drawn" comes with it.
static napi_value listen(napi_env env, napi_callback_info info) {
  if (listener) napi_delete_reference(env, listener);
  napi_create_reference(env, argument(env, info), 1, &listener);
  return empty(env);
}

static void cleanup(void *) {
  for (AFMapSession *s in sessions.allValues) stop(s);
  [sessions removeAllObjects];
  listener = nullptr; theEnv = nullptr;
}

static napi_value init(napi_env env, napi_value exports) {
  sessions = [NSMutableDictionary new];
  spare = [NSMutableArray new];
  theEnv = env;
  napi_add_env_cleanup_hook(env, cleanup, nullptr);
  napi_property_descriptor methods[] = {
    {"open", nullptr, openMap, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"camera", nullptr, camera, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"state", nullptr, readState, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"close", nullptr, closeMap, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"listen", nullptr, listen, nullptr, nullptr, nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports, 5, methods); return exports;
}
NAPI_MODULE(NODE_GYP_MODULE_NAME, init)
