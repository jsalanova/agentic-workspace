// Makes the ambient background react to the pointer: sets --px/--py (-1..1, eased) that styles.css uses to
// shift each gradient blob by a different amount. Stops requesting frames once it has caught up.
export function startAmbientParallax() {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || !window.matchMedia("(pointer: fine)").matches) return;
  const root = document.documentElement;
  let x = 0, y = 0, tx = 0, ty = 0, raf = 0;

  const tick = () => {
    x += (tx - x) * 0.015;
    y += (ty - y) * 0.015;
    root.style.setProperty("--px", x.toFixed(3));
    root.style.setProperty("--py", y.toFixed(3));
    raf = Math.abs(tx - x) + Math.abs(ty - y) > 0.002 ? requestAnimationFrame(tick) : 0;
  };
  window.addEventListener("pointermove", (e) => {
    tx = (e.clientX / window.innerWidth) * 2 - 1;
    ty = (e.clientY / window.innerHeight) * 2 - 1;
    if (!raf) raf = requestAnimationFrame(tick);
  }, { passive: true });
}
