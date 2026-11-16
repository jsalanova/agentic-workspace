import React from "react";

// Subtask states in progress order, with the colour of each segment.
export const SEGMENTS = [["DONE", "--pine"], ["IN_REVIEW", "--iris"], ["IN_PROGRESS", "--gold"], ["BLOCKED", "--love"]];

export default function SubtaskBar({ counts = {}, className = "" }) {
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return (
    <span className={`progress-bar ${className}`}>
      {SEGMENTS.map(([s, c]) => counts[s] ? <span key={s} style={{ width: `${(counts[s] / total) * 100}%`, background: `var(${c})` }} title={`${counts[s]} ${s.toLowerCase().replace("_", " ")}`} /> : null)}
    </span>
  );
}
