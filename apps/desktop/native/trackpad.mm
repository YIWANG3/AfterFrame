// Tells a two-finger swipe from a mouse wheel, for the lightbox
// (electron/trackpad.js). A page gets the same wheel events from both, with
// nothing to say when the fingers touch down or lift.
//
//   watch(callback) → calls callback(phase, natural) before the page gets the
//     event it is about: "began" as the fingers touch down or start to move,
//     "ended" as they lift, "cancelled", "rested" once the momentum that may
//     follow has run out, and "wheel" at the first turn of a mouse wheel after
//     a swipe. natural: the content follows the fingers (System Settings).
//   post({ phase, momentum, window, x, y, deltaY }) → puts a trackpad's scroll
//     event in the app's queue: on no window, or at x, y from the top left of
//     the content of one (its getNativeWindowHandle()), deltaY points down the
//     page. For tests, which have no fingers.
#import <AppKit/AppKit.h>
#include <node_api.h>

namespace {

napi_env g_env = nullptr;
napi_ref g_callback = nullptr;
id g_monitor = nil;
bool g_touching = false;
// The last scroll was a trackpad's (its momentum included).
bool g_trackpad = false;

void tell(const char *phase, bool natural) {
  napi_handle_scope scope;
  if (!g_callback || napi_open_handle_scope(g_env, &scope) != napi_ok) return;
  napi_value callback, global, argv[2];
  napi_get_reference_value(g_env, g_callback, &callback);
  napi_get_global(g_env, &global);
  napi_create_string_utf8(g_env, phase, NAPI_AUTO_LENGTH, &argv[0]);
  napi_get_boolean(g_env, natural, &argv[1]);
  napi_make_callback(g_env, nullptr, global, callback, 2, argv, nullptr);
  napi_close_handle_scope(g_env, scope);
}

void seen(NSEvent *event) {
  const NSEventPhase phase = event.phase, momentum = event.momentumPhase;
  const bool natural = event.directionInvertedFromDevice;
  if (phase == NSEventPhaseNone && momentum == NSEventPhaseNone) {
    if (g_trackpad) tell("wheel", natural);
    g_trackpad = g_touching = false;
    return;
  }
  // Two resting fingers come first as MayBegin, and Began follows it or not.
  if (phase & (NSEventPhaseMayBegin | NSEventPhaseBegan)) {
    if (!g_touching) tell("began", natural);
    g_trackpad = g_touching = true;
  } else if (phase & (NSEventPhaseEnded | NSEventPhaseCancelled)) {
    if (g_touching) tell(phase & NSEventPhaseEnded ? "ended" : "cancelled", natural);
    g_touching = false;
  } else if (momentum & (NSEventPhaseEnded | NSEventPhaseCancelled)) {
    tell("rested", natural);
  }
}

// Node is gone before the last events are.
void stop(void *) {
  if (g_monitor) [NSEvent removeMonitor:g_monitor];
  g_monitor = nil;
  g_callback = nullptr;
}

napi_value watch(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1], result;
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  napi_valuetype type = napi_undefined;
  if (argc) napi_typeof(env, argv[0], &type);
  if (type != napi_function) {
    napi_throw_type_error(env, nullptr, "watch needs a function");
    return nullptr;
  }
  if (g_callback) napi_delete_reference(env, g_callback);
  g_env = env;
  napi_create_reference(env, argv[0], 1, &g_callback);
  if (!g_monitor) {
    napi_add_env_cleanup_hook(env, stop, nullptr);
    g_monitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskScrollWheel handler:^NSEvent *(NSEvent *event) {
      seen(event);
      return event;
    }];
  }
  napi_get_boolean(env, g_monitor != nil, &result);
  return result;
}

int64_t integer(napi_env env, napi_value object, const char *name) {
  napi_value value;
  int64_t out = 0;
  if (napi_get_named_property(env, object, name, &value) == napi_ok) napi_get_value_int64(env, value, &out);
  return out;
}

// The view of the window a test scrolls in, or nil.
NSView *viewOf(napi_env env, napi_value object) {
  napi_value handle;
  bool isBuffer = false;
  void *data = nullptr;
  size_t length = 0;
  if (napi_get_named_property(env, object, "window", &handle) != napi_ok
    || napi_is_buffer(env, handle, &isBuffer) != napi_ok || !isBuffer
    || napi_get_buffer_info(env, handle, &data, &length) != napi_ok || length != sizeof(void *)) return nil;
  return (__bridge NSView *)*static_cast<void **>(data);
}

// The field of a CGEvent that an NSEvent made of it has its window's number from.
constexpr CGEventField kWindowNumberField = static_cast<CGEventField>(51);

napi_value post(napi_env env, napi_callback_info info) {
  @autoreleasepool {
    size_t argc = 1;
    napi_value argv[1], result;
    napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
    NSView *view = argc ? viewOf(env, argv[0]) : nil;
    // Down the page is up for the event.
    const int32_t delta = view ? static_cast<int32_t>(-integer(env, argv[0], "deltaY")) : 0;
    CGEventRef scroll = CGEventCreateScrollWheelEvent2(nullptr, kCGScrollEventUnitPixel, 1, delta, 0, 0);
    if (view && scroll) {
      const NSPoint inView = NSMakePoint(integer(env, argv[0], "x"), NSHeight(view.bounds) - integer(env, argv[0], "y"));
      const NSPoint onScreen = [view.window convertPointToScreen:[view convertPoint:inView toView:nil]];
      CGEventSetLocation(scroll, CGPointMake(onScreen.x, NSMaxY(NSScreen.screens.firstObject.frame) - onScreen.y));
      CGEventSetIntegerValueField(scroll, kWindowNumberField, view.window.windowNumber);
    }
    if (argc && scroll) {
      CGEventSetIntegerValueField(scroll, kCGScrollWheelEventScrollPhase, integer(env, argv[0], "phase"));
      CGEventSetIntegerValueField(scroll, kCGScrollWheelEventMomentumPhase, integer(env, argv[0], "momentum"));
      [NSApp postEvent:[NSEvent eventWithCGEvent:scroll] atStart:NO];
    }
    if (scroll) CFRelease(scroll);
    napi_get_undefined(env, &result);
    return result;
  }
}

napi_value init(napi_env env, napi_value exports) {
  napi_property_descriptor methods[] = {
    {"watch", nullptr, watch, nullptr, nullptr, nullptr, napi_default, nullptr},
    {"post", nullptr, post, nullptr, nullptr, nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports, sizeof(methods) / sizeof(methods[0]), methods);
  return exports;
}

}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, init)
