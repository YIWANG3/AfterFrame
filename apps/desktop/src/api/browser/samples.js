// The sample library the welcome page opens. Each entry page brings its own:
// try-main.jsx the try page's photos, demo-main.jsx the ones the desktop app
// ships with, which the scripted demos play on.

let load = async () => [];

// `loader`: async () => [{ name, url, thumb, metadata, rating?, tags? }], in
// the order the photos join the catalog.
export function setSampleLibrary(loader) {
  load = loader;
}

export const loadSampleLibrary = () => load();
