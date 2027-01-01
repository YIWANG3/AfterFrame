import { cx } from "../ui";

const files = import.meta.glob("../assets/onboarding/*.webp", { eager: true, import: "default" });

// One of the onboarding's chalk drawings: white chalk on the dark theme,
// charcoal on the light one, the rainbow the same in both. index.css
// (.chalk-art) shows the one of the theme.
export default function ChalkArt({ name, className }) {
  return ["dark", "light"].map((theme) => (
    <img key={theme} src={files[`../assets/onboarding/${name}-${theme}.webp`]} alt="" draggable={false}
      data-chalk={theme} className={cx("chalk-art", className)} />
  ));
}
