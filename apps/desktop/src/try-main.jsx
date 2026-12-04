// The try page (web.html): the web build's App on its own sample library,
// whose list of photos waits for the click that opens it.
import "./hooks/phoneLayoutOn";
import { setSampleLibrary } from "./api/browser/samples";
import { loadOrReload } from "./samples/loadOrReload";
import "./web-main.jsx";

setSampleLibrary(async () => (await loadOrReload(() => import("./samples/tryPhotos"))).default());
