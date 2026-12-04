// Only the try page has a phone layout (usePhoneLayout). The site's demos run
// on the same bridge, on tablets too, and their tours expect the desktop's.
// Imported before the app.
document.documentElement.setAttribute("data-phone-layout", "");
