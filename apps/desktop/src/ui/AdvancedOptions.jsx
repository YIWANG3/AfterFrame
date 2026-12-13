import { ChevronRight } from "lucide-react";

// Native disclosure keeps keyboard support and the controls' local state.
// Each new panel starts collapsed, independent of the user's saved values.
export default function AdvancedOptions({ label, status, children }) {
  return (
    <details className="group/advanced">
      <summary className="flex min-h-9 cursor-pointer list-none items-center gap-1.5 rounded-md py-2 text-[11px] font-medium text-muted hover:text-text [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0 group-open/advanced:rotate-90" />
        {label}
        {status && <span className="ml-auto shrink-0 text-[10px] text-muted2">{status}</span>}
      </summary>
      {children}
    </details>
  );
}
