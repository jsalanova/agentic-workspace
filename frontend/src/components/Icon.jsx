import React from "react";

const ICONS = {
  maximize: "M9 4H4v5M15 4h5v5M4 15v5h5M20 15v5h-5",
  minimize: "M4 9h5V4M20 9h-5V4M9 20v-5H4M15 20v-5h5",
  close: "M6 6l12 12M18 6L6 18",
  alert: "M12 3L2 20h20L12 3zM12 9v4m0 3v.2",
  plus: "M12 5v14M5 12h14",
  search: "M17 10a7 7 0 11-14 0 7 7 0 0114 0zM15 15l6 6",
  collapse: "M15 6l-6 6 6 6",
  expand: "M9 6l6 6-6 6",
  home: "M3 11l9-8 9 8M5 9.5V20h5v-6h4v6h5V9.5",
  agents: "M12 4v3M4 7h16v13H4zM2 12v4M22 12v4M9 12v2M15 12v2M9 17h6",
  inbox: "M3 13l3-9h12l3 9v7H3zM3 13h5l2 3h4l2-3h5",
  folder: "M3 6a2 2 0 012-2h5l2 3h7a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2z",
  repo: "M4 5a2 2 0 012-2h12v15H6a2 2 0 00-2 2zM4 20a2 2 0 012-2h12",
  book: "M4 4h16v16H4zM8 9h8M8 13h8M8 17h5",
  knowledge: "M12 3C7 3 4 5 4 7.5S7 12 12 12s8-2 8-4.5S17 3 12 3zM4 7.5v9C4 19 7 21 12 21s8-2 8-4.5v-9",
  tools: "M14.7 6.3a4 4 0 00-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 005.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z",
  templates: "M5 3h14v18H5zM9 8h6M9 12h6M9 16h3",
  todo: "M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2",
  initiatives: "M12 3l9 5-9 5-9-5zM3 13l9 5 9-5M3 17.5l9 5 9-5",
  skills: "M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.5 6.6 19.5l1.2-6L3.3 9.3l6.1-.7z",
};

export default function Icon({ name, size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[name]} /></svg>
  );
}
