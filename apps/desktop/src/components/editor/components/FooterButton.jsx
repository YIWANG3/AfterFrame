// A panel's footer button (Reset / Undo / Redo / Done): an icon, a
// label or both; `primary` is the accent-filled Done. `title`: what an icon alone
// is, as its tooltip and its accessible name.

import { Button } from "../../../ui";

export default function FooterButton({ icon: Icon, label, onClick, disabled = false, busy = false, primary = false, testId, title }) {
  return (
    <Button
      variant={primary ? "primary" : label ? "secondary" : "iconFilled"}
      disabled={disabled}
      aria-busy={busy || undefined}
      onClick={onClick}
      data-testid={testId}
      title={title}
      aria-label={title}
      className="gap-1.5"
    >
      {Icon ? <Icon className="h-4 w-4" /> : null}
      {label ? <span>{label}</span> : null}
    </Button>
  );
}
