import { useEffect } from "react";

const FOCUSABLE = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

// Traps Tab focus inside `ref` while `active`, restores previous focus on close, and invokes `onEscape` on Escape.
export default function useFocusTrap(ref, active, onEscape) {
  useEffect(() => {
    if (!active) return;
    const prev = document.activeElement;
    const el = ref.current;
    if (el && !el.contains(document.activeElement)) {
      const first = [...el.querySelectorAll(FOCUSABLE)].find((n) => n.getClientRects().length);
      (first || el).focus?.({ preventScroll: true });
    }
    const onKey = (e) => {
      if (e.defaultPrevented) return;
      if (e.key === "Escape" && onEscape) {
        e.preventDefault();
        onEscape();
        return;
      }
      if (e.key !== "Tab" || !el) return;
      const nodes = [...el.querySelectorAll(FOCUSABLE)].filter((n) => n.getClientRects().length);
      if (!nodes.length) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (e.shiftKey) {
        if (document.activeElement === first || document.activeElement === el) {
          e.preventDefault();
          last.focus();
        }
      } else if (document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (prev && typeof prev.focus === "function" && document.contains(prev)) {
        prev.focus({ preventScroll: true });
      }
    };
  }, [ref, active, onEscape]);
}
