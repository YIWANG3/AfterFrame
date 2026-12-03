// In-process Node-API bridge to large-image.swift.
//
//   decode({path, minPixels, maxEdge}) → promise of null, or
//     {surface, width, height, orientation, layout, profile, codedWidth, codedHeight}
//     `surface` is a Buffer holding the IOSurfaceRef, as Electron's sharedTexture
//     takes it; give it back with release(surface), once.
//   live() → how many surfaces are out.
#include <node_api.h>
#include <atomic>
#include <string>

extern "C" {
void *af_large_image_decode(const char *, int64_t, int32_t, int32_t *);
void af_large_image_release(void *);
}

namespace {

std::atomic<int32_t> g_live{0};

struct Job {
  napi_async_work work = nullptr;
  napi_deferred deferred = nullptr;
  std::string path;
  int64_t min_pixels = 0;
  int32_t max_edge = 0;
  int32_t out[7] = {0};
  void *surface = nullptr;
};

bool GetString(napi_env env, napi_value object, const char *name, std::string *out) {
  napi_value value;
  size_t length = 0;
  if (napi_get_named_property(env, object, name, &value) != napi_ok) return false;
  if (napi_get_value_string_utf8(env, value, nullptr, 0, &length) != napi_ok) return false;
  out->resize(length);
  return napi_get_value_string_utf8(env, value, out->data(), length + 1, &length) == napi_ok;
}

bool GetNumber(napi_env env, napi_value object, const char *name, double *out) {
  napi_value value;
  return napi_get_named_property(env, object, name, &value) == napi_ok && napi_get_value_double(env, value, out) == napi_ok;
}

void SetNumber(napi_env env, napi_value object, const char *name, double number) {
  napi_value value;
  napi_create_double(env, number, &value);
  napi_set_named_property(env, object, name, value);
}

void Execute(napi_env, void *data) {
  Job *job = static_cast<Job *>(data);
  job->surface = af_large_image_decode(job->path.c_str(), job->min_pixels, job->max_edge, job->out);
}

void Complete(napi_env env, napi_status, void *data) {
  Job *job = static_cast<Job *>(data);
  napi_value result;
  napi_get_null(env, &result);
  if (job->surface) {
    napi_value object, buffer;
    void *copy;
    if (napi_create_object(env, &object) == napi_ok &&
        napi_create_buffer_copy(env, sizeof(void *), &job->surface, &copy, &buffer) == napi_ok &&
        napi_set_named_property(env, object, "surface", buffer) == napi_ok) {
      const char *names[] = {"width", "height", "orientation", "layout", "profile", "codedWidth", "codedHeight"};
      for (int i = 0; i < 7; i++) SetNumber(env, object, names[i], job->out[i]);
      g_live++;
      result = object;
    } else {
      af_large_image_release(job->surface);
    }
  }
  napi_resolve_deferred(env, job->deferred, result);
  napi_delete_async_work(env, job->work);
  delete job;
}

napi_value Decode(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1], promise, name;
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  Job *job = new Job;
  double min_pixels = 0, max_edge = 0;
  if (argc < 1 || !GetString(env, argv[0], "path", &job->path) || !GetNumber(env, argv[0], "minPixels", &min_pixels) ||
      !GetNumber(env, argv[0], "maxEdge", &max_edge)) {
    delete job;
    napi_throw_type_error(env, nullptr, "decode needs {path, minPixels, maxEdge}");
    return nullptr;
  }
  job->min_pixels = static_cast<int64_t>(min_pixels);
  job->max_edge = static_cast<int32_t>(max_edge);
  napi_create_promise(env, &job->deferred, &promise);
  napi_create_string_utf8(env, "large-image", NAPI_AUTO_LENGTH, &name);
  napi_create_async_work(env, nullptr, name, Execute, Complete, job, &job->work);
  napi_queue_async_work(env, job->work);
  return promise;
}

napi_value Release(napi_env env, napi_callback_info info) {
  size_t argc = 1, length = 0;
  napi_value argv[1];
  void *data = nullptr;
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 1 || napi_get_buffer_info(env, argv[0], &data, &length) != napi_ok || length != sizeof(void *)) {
    napi_throw_type_error(env, nullptr, "release needs a surface");
    return nullptr;
  }
  // Emptied, so a second release of the same Buffer is nothing.
  void *surface = *static_cast<void **>(data);
  *static_cast<void **>(data) = nullptr;
  if (surface) {
    af_large_image_release(surface);
    g_live--;
  }
  return nullptr;
}

napi_value Live(napi_env env, napi_callback_info) {
  napi_value value;
  napi_create_int32(env, g_live, &value);
  return value;
}

}  // namespace

NAPI_MODULE_INIT() {
  const napi_property_descriptor properties[] = {
    {"decode", nullptr, Decode, nullptr, nullptr, nullptr, napi_enumerable, nullptr},
    {"release", nullptr, Release, nullptr, nullptr, nullptr, napi_enumerable, nullptr},
    {"live", nullptr, Live, nullptr, nullptr, nullptr, napi_enumerable, nullptr},
  };
  napi_define_properties(env, exports, 3, properties);
  return exports;
}
