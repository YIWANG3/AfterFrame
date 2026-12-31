import logo from "../assets/logo-dark.webp";
import { cx } from "../ui";

// The chalk frame, straight on the app's own ground. Chalk doesn't show on a
// light one: in the light theme it stands on a piece of its own dark
// (index.css, .app-logo).
export default function AppLogo({ className, alt = "" }) {
  return <img src={logo} alt={alt} className={cx("app-logo", className)} />;
}
