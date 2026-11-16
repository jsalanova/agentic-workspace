import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion } from "motion/react";

// One floating label for the collapsed sidebar: any element with `data-tip` shows it on hover/focus.
// It is a single element that glides between items; it is `fixed` because the sidebar clips its overflow.
export default function SidebarTip({ enabled, containerRef }) {
  const [tip, setTip] = useState({ text: "", sub: "", top: 0, left: 0, visible: false, fresh: true });
  const timer = useRef(null);
  const visible = useRef(false);
  const current = useRef(null);
  visible.current = tip.visible;

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !enabled) { setTip((t) => ({ ...t, visible: false })); return undefined; }
    const hideNow = () => { clearTimeout(timer.current); current.current = null; setTip((t) => ({ ...t, visible: false, fresh: true })); };
    const open = (t) => {
      const r = t.getBoundingClientRect();
      setTip((prev) => ({
        text: t.dataset.tip, sub: t.dataset.tipSub || "", top: r.top + r.height / 2, left: r.right + 14,
        visible: true, fresh: !prev.visible, // appearing from hidden: place it instantly, then glide between items
      }));
    };
    const select = (t) => {
      if (t === current.current) return;
      current.current = t;
      clearTimeout(timer.current);
      timer.current = setTimeout(() => open(t), visible.current ? 0 : 140);
    };
    // the label follows the item nearest to the cursor (like the Dock), not only the one under it
    const move = (e) => {
      let best = null, bestD = 30;
      el.querySelectorAll("[data-tip]").forEach((t) => {
        const r = t.getBoundingClientRect();
        const d = e.clientY < r.top ? r.top - e.clientY : e.clientY > r.bottom ? e.clientY - r.bottom : 0;
        if (d < bestD) { best = t; bestD = d; }
      });
      if (best) select(best); else hideNow();
    };
    const focus = (e) => { const t = e.target.closest && e.target.closest("[data-tip]"); if (t) { current.current = null; select(t); } };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerleave", hideNow);
    el.addEventListener("focusin", focus);
    el.addEventListener("focusout", hideNow);
    el.addEventListener("scroll", hideNow);
    el.addEventListener("click", hideNow);
    return () => {
      clearTimeout(timer.current);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerleave", hideNow);
      el.removeEventListener("focusin", focus);
      el.removeEventListener("focusout", hideNow);
      el.removeEventListener("scroll", hideNow);
      el.removeEventListener("click", hideNow);
    };
  }, [enabled, containerRef]);

  // Dock-style magnification: glyphs grow with the cursor's vertical proximity (gaussian falloff, neighbours included).
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !enabled) return undefined;
    let raf = 0;
    const glyphs = () => [...el.querySelectorAll(".nav-item svg, .icon-btn svg, .avatar")];
    const reset = () => { cancelAnimationFrame(raf); glyphs().forEach((g) => { g.style.setProperty("--mag", 1); g.classList.remove("mag-on"); }); };
    const move = (e) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => glyphs().forEach((g) => {
        const r = g.getBoundingClientRect();
        const d = Math.abs(e.clientY - (r.top + r.height / 2));
        const max = g.classList.contains("avatar") ? 1.3 : 1.65;
        const m = 1 + (max - 1) * Math.exp(-((d / 64) ** 2));
        g.style.setProperty("--mag", m.toFixed(3));
        g.classList.toggle("mag-on", m > 1.15);
      }));
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerleave", reset);
    return () => { el.removeEventListener("pointermove", move); el.removeEventListener("pointerleave", reset); reset(); };
  }, [enabled, containerRef]);

  return createPortal(
    <motion.div className="side-tip" role="tooltip" initial={false}
      animate={{ opacity: tip.visible ? 1 : 0, scale: tip.visible ? 1 : 0.94, top: tip.top, left: tip.left }}
      transition={{
        opacity: { duration: 0.14 }, scale: { duration: 0.14 },
        top: tip.fresh ? { duration: 0 } : { type: "spring", stiffness: 520, damping: 34, mass: 0.6 },
        left: { duration: 0 },
      }}
      style={{ y: "-50%" }}>
      <b>{tip.text}</b>{tip.sub && <span>{tip.sub}</span>}
    </motion.div>,
    document.body
  );
}
