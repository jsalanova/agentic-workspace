import React, { useLayoutEffect, useRef } from "react";

// Textarea that grows with its content (up to maxHeight, then scrolls).
export default function AutoTextarea({ value, minHeight = 160, maxHeight = 520, className = "input", ...props }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(Math.max(el.scrollHeight + 2, minHeight), maxHeight)}px`;
  }, [value, minHeight, maxHeight]);
  return <textarea ref={ref} className={className} value={value} {...props} />;
}
