import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import Markdown from "./Markdown.jsx";

// The whole page as it will read once published: header, sections, roadmap and epics.
export default function InitiativePreview({ initiativeId, version, onError }) {
  const [md, setMd] = useState(null);
  const [drafts, setDrafts] = useState(false);
  useEffect(() => {
    api.initiativeExport(initiativeId, "markdown", drafts).then((r) => setMd(r.content)).catch((e) => onError(e.message));
  }, [initiativeId, drafts, version]);
  return (
    <div style={{ marginTop: 12 }}>
      <label className="row muted" style={{ marginBottom: 10 }}>
        <input type="checkbox" checked={drafts} onChange={(e) => setDrafts(e.target.checked)} />
        Include pending drafts (otherwise only approved text)
      </label>
      {md === null ? <span className="skeleton" style={{ height: 200 }} /> : <div className="preview-page"><Markdown>{md}</Markdown></div>}
    </div>
  );
}
