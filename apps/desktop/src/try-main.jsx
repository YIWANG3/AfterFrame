// The try page (web.html): the web build's App on its own sample library,
// whose list of photos waits for the click that opens it.
import { setSampleLibrary } from "./api/browser/samples";
import "./web-main.jsx";

setSampleLibrary(async () => (await import("./samples/tryPhotos")).default());
