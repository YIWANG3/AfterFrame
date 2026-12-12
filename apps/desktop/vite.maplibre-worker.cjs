// MapLibre 6 ships an ES-module worker. Passing Vite's `?worker&url` result
// through MapLibre loses Vite's worker-constructor metadata in development,
// so Chromium starts that URL as a classic worker and rejects its first
// `import` statement. Serve one explicitly classic, self-contained worker in
// development and emit the same file for packaged builds. Both configs use
// this one plugin: the web build once served the worker only in development,
// and its published /try/ page's worker was a 404 that left the map on
// "Loading map…" forever (#524).
//
// The file is a .js, not a .cjs: static hosts (GitHub Pages, vite preview)
// serve .cjs as application/node, and Firefox runs a worker only when it comes
// as JavaScript. mapData.js tells MapLibre it is classic another way.
const esbuild = require("esbuild");

const WORKER_FILE = "maplibre-worker.js";

function maplibreClassicWorker() {
  let bundlePromise = null;
  const buildWorker = () => {
    if (!bundlePromise) {
      bundlePromise = esbuild.build({
        entryPoints: [require.resolve("maplibre-gl/dist/maplibre-gl-worker.mjs")],
        bundle: true,
        format: "iife",
        platform: "browser",
        target: "chrome120",
        minify: true,
        write: false,
      }).then((result) => result.outputFiles[0].text);
    }
    return bundlePromise;
  };

  return {
    name: "afterframe-maplibre-classic-worker",
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        if (request.url?.split("?", 1)[0] !== `/${WORKER_FILE}`) return next();
        try {
          response.statusCode = 200;
          response.setHeader("Content-Type", "text/javascript; charset=utf-8");
          response.setHeader("Cache-Control", "no-cache");
          response.end(await buildWorker());
        } catch (error) {
          next(error);
        }
      });
    },
    async generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: WORKER_FILE,
        source: await buildWorker(),
      });
    },
  };
}

module.exports = { maplibreClassicWorker };
