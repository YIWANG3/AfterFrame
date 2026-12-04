// Hands this page to another device: the system's share sheet where there is
// one, the clipboard where there isn't. "shared" | "cancelled" | "copied" |
// "failed".
export async function passOn(url = window.location.href) {
  if (navigator.share) {
    try {
      await navigator.share({ title: "AfterFrame", url });
      return "shared";
    } catch (error) {
      if (error?.name === "AbortError") return "cancelled";
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    return "copied";
  } catch {
    return "failed";
  }
}
