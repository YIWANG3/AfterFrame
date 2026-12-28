// Apple's map behind the page: an MKMapView under the web contents, seen
// through a hole the page leaves in its own background (src/components/map/
// appleBase.js). The page's MapLibre map stays on top, transparent: it has the
// photos, the gestures and the camera, and this view only follows that camera.
// Both draw Web Mercator, so the two line up to the pixel once a move settles.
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

@interface AFMapView : MKMapView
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
@property(nonatomic, strong) AFMapView *map;
@property(nonatomic) BOOL drawn;
@property(nonatomic) BOOL satellite;
@property(nonatomic) BOOL dark;
@property(nonatomic) BOOL styled;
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

@implementation AFMapSession
- (void)mapViewDidFinishRenderingMap:(MKMapView *)view fullyRendered:(BOOL)full {
  if (!full) return;
  self.drawn = YES;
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

static void restyle(AFMapSession *s, BOOL dark, BOOL satellite) {
  if (s.styled && s.dark == dark && s.satellite == satellite) return;
  s.styled = YES; s.dark = dark; s.satellite = satellite;
  s.map.appearance = [NSAppearance appearanceNamed:dark ? NSAppearanceNameDarkAqua : NSAppearanceNameAqua];
  CGFloat grey = dark ? 0.16 : 0.95;
  s.backing.layer.backgroundColor = [NSColor colorWithSRGBRed:grey green:grey blue:grey alpha:1].CGColor;
  if (@available(macOS 13.0, *)) {
    // Flat: the realistic one turns into a globe, which no Mercator map lies on.
    s.map.preferredConfiguration = satellite
      ? [[MKHybridMapConfiguration alloc] initWithElevationStyle:MKMapElevationStyleFlat]
      : [[MKStandardMapConfiguration alloc] initWithElevationStyle:MKMapElevationStyleFlat];
  } else {
    s.map.mapType = satellite ? MKMapTypeHybrid : MKMapTypeStandard;
  }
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
      s.map = [[AFMapView alloc] initWithFrame:NSMakeRect(0, 0, 400, 300)];
      s.map.pitchEnabled = NO; s.map.rotateEnabled = NO;
      s.map.showsCompass = NO; s.map.showsZoomControls = NO; s.map.showsScale = NO;
      [s.backing addSubview:s.map];
    }
    s.backing.hidden = YES;
    s.drawn = NO;
    s.map.delegate = s;
    restyle(s, flag(env, arg, "dark"), flag(env, arg, "satellite"));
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
  MKMapRect seen = s.map.visibleMapRect;
  setNumber(env, out, "west", seen.origin.x / world);
  setNumber(env, out, "north", seen.origin.y / world);
  setNumber(env, out, "across", seen.size.width / world);
  setNumber(env, out, "down", seen.size.height / world);
  setNumber(env, out, "width", s.map.frame.size.width);
  setNumber(env, out, "height", s.map.frame.size.height);
  NSRect inParent = [s.map convertRect:s.map.bounds toView:s.backing.superview];
  setNumber(env, out, "x", inParent.origin.x);
  setNumber(env, out, "y", s.backing.superview.isFlipped ? inParent.origin.y
    : s.backing.superview.bounds.size.height - NSMaxY(inParent));
  setBool(env, out, "drawn", s.drawn);
  setBool(env, out, "visible", !s.backing.hidden);
  setBool(env, out, "dark", s.dark);
  setBool(env, out, "satellite", s.satellite);
  return out;
}

// Where the page's map is (points from the window's top left) and what it
// shows: its top left corner and its width in worlds (0..1, Web Mercator).
// Answers with what the view then shows, which is not the same past MapKit's
// own limits (it never shows more than half the world across).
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
      NSRect frame = NSMakeRect(x - left, y - top, w, h);
      if (!NSEqualRects(frame, s.map.frame)) s.map.frame = frame;
      const double world = MKMapSizeWorld.width;
      [s.map setVisibleMapRect:MKMapRectMake(number(env, arg, "west") * world, number(env, arg, "north") * world,
                                             across * world, across * h / w * world) animated:NO];
    }
    if (s.backing.hidden == shown) s.backing.hidden = !shown;
    [CATransaction commit];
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
  s.map.delegate = nil;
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

// listen(callback): (id, "drawn" | "failed") from the views' delegates.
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
