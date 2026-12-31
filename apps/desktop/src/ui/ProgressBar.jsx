import cx from "./cx";

// How far something is, 0 to 1. Every progress bar of the app is this one:
// `className` places it, `still` is one that has stopped on its way.
export default function ProgressBar({ value, label, still = false, className }) {
  const share = Math.max(0, Math.min(1, value || 0));
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)}
      className={cx("h-1 overflow-hidden rounded-full bg-[var(--fill-3)]", className)}>
      <div className={cx("h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none", still ? "bg-text/40" : "bg-accent")}
        style={{ width: share * 100 + "%" }} />
    </div>
  );
}
