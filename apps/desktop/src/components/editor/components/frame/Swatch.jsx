// One colour to press, round, in a row of them.

export default function Swatch({ color, isOn, label, ...more }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={isOn}
      className={`h-[18px] w-[18px] flex-none rounded-full border transition ${
        isOn ? "border-[rgb(var(--accent-color))] ring-1 ring-[rgb(var(--accent-color))]" : "border-border/70 hover:border-muted"
      }`}
      style={{ background: color }}
      {...more}
    />
  );
}
