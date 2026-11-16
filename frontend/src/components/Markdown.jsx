import React, { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

let mermaidReady;
let seq = 0;
const loadMermaid = () => (mermaidReady ||= import("mermaid").then((m) => {
  m.default.initialize({ startOnLoad: false, theme: "dark", securityLevel: "strict" });
  return m.default;
}));

// Renders a ```mermaid block as an SVG diagram (lazy-loaded); a syntax error shows the source instead.
function Mermaid({ code }) {
  const ref = useRef(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let live = true;
    loadMermaid().then((m) => m.render(`mmd-${++seq}`, code))
      .then(({ svg }) => { if (live && ref.current) { ref.current.innerHTML = svg; setErr(""); } })
      .catch((e) => { if (live) setErr(String(e.message || e)); });
    return () => { live = false; };
  }, [code]);
  if (err) return <pre className="mermaid-err" title={err}>{code}</pre>;
  return <div className="mermaid-box" ref={ref} />;
}

const Code = ({ node, inline, className, children, ...p }) =>
  /language-mermaid/.test(className || "") ? <Mermaid code={String(children).trim()} /> : <code className={className} {...p}>{children}</code>;

// Read-only markdown renderer (GFM tables, subtask lists, code blocks, Mermaid). Raw HTML is not rendered.
export default function Markdown({ children }) {
  return (
    <div className="markdown">
      <ReactMarkdown remarkPlugins={[remarkGfm]}
        components={{ a: ({ node, ...p }) => <a {...p} target="_blank" rel="noopener noreferrer" />, code: Code }}>
        {children}
      </ReactMarkdown>
    </div>
  );
}
