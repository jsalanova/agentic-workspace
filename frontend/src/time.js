// Safe UTC timestamp parsing and short local formatting shared across Task Workspace views.
export function parseUtc(ts) {
  if (!ts) return new Date(0);
  const s = String(ts);
  return new Date(s.endsWith("Z") || /[+-]\d\d:\d\d$/.test(s) ? s : `${s}Z`);
}

export function fmtShortDateTime(ts) {
  const d = parseUtc(ts);
  if (Number.isNaN(d.getTime())) return String(ts || "");
  return d.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
}

export function fmtTime(ts) {
  const d = parseUtc(ts);
  if (Number.isNaN(d.getTime())) return String(ts || "");
  return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}
