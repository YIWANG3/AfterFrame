// What Proof shows, drawn small: a photo in the middle of a sheet. In outline, with the lines of
// the lucide icons it stands among (24 grid, round ends); the class gives it their width and
// wash too (index.css).

import { cx } from "../../ui";

export default function ProofIcon({ className }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={cx("lucide", className)}>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <rect x="7" y="8.5" width="10" height="7" rx="0.5" />
    </svg>
  );
}
