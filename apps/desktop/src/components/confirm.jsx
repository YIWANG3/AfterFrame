import { useEffect, useRef, useState } from "react";
import ConfirmDialog from "./ConfirmDialog";

/* ─── Global confirm() ────────────────────────────────────────
   Mount <ConfirmHost /> once near the app root. Then any module —
   component or not — can `await confirm({ title, message, ... })`
   and get back true (confirmed) / false (cancelled), without prop
   drilling or context. Mirrors window.confirm() but App-styled.

   Usage:
     import { confirm } from "./components/confirm";
     if (await confirm({ title, message, danger: true })) { ... }
*/

let request = null;
let dismiss = null;
let closed = 0;
let isOpen = false;

// The question that is open is put away, as if it was cancelled: what it is
// about isn't there any more (another library is opened).
export function closeQuestion() {
  closed += 1;
  dismiss?.();
}

// How many times it was: once this has changed, a question still to come is about the library that was left.
export const timesClosed = () => closed;

export function confirm(options) {
  if (!request) return Promise.resolve(false);
  return request(options).then((result) => result === true);
}

// Whether a question is open.
export const isAsking = () => isOpen;

// Which of several actions: `choices` is [{ id, label, danger }]; resolves to
// the id picked, or null on Cancel / Esc. `until`: a promise; once it is through the
// question goes by itself, and that is null too.
export function choose(options) {
  if (!request) return Promise.resolve(null);
  return request(options).then((result) => (typeof result === "string" ? result : null));
}

export function ConfirmHost() {
  const [state, setState] = useState(null);
  const resolveRef = useRef(null);

  const settle = (result) => {
    isOpen = false;
    setState(null);
    const resolve = resolveRef.current;
    resolveRef.current = null;
    resolve?.(result);
  };

  useEffect(() => {
    request = (options) =>
      new Promise((resolve) => {
        // A second request while one is open: resolve the stale one false.
        resolveRef.current?.(false);
        resolveRef.current = resolve;
        isOpen = true;
        setState(options || {});
        void options?.until?.then(() => { if (resolveRef.current === resolve) settle(false); });
      });
    dismiss = () => { if (resolveRef.current) settle(false); };
    return () => { request = null; dismiss = null; isOpen = false; };
  }, []);

  return (
    <ConfirmDialog
      open={!!state}
      {...(state || {})}
      onConfirm={() => settle(true)}
      onChoose={(id) => settle(id)}
      onCancel={() => settle(false)}
    />
  );
}
