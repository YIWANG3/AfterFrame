// The site's hero demo (demo.html): the web build's real App on the browser
// bridge, with a director that plays a scripted tour over it until the
// visitor takes over. web-main renders the app; the director only clicks,
// types and presses keys the way a person would.
import "./demo/storage";
import { setSampleLibrary } from "./api/browser/samples";
import bundledPhotos from "./samples/bundledPhotos";
import "./web-main.jsx";
import { startDirector } from "./demo/director";

setSampleLibrary(async () => bundledPhotos);
startDirector();
