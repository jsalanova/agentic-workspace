import React, { useEffect, useState } from "react";
import { motion } from "motion/react";
import { api } from "../api.js";
import Icon from "./Icon.jsx";

const PALETTE = ["--iris", "--foam", "--rose", "--gold", "--love", "--pine"];

// `color` is a theme variable; the card glows with it on hover.
const SERVICES = [
  { id: "repos", icon: "repo", color: "--foam", title: "Repositories", text: "Registry of the repos agents can work on, with their verify command." },
  { id: "skills", icon: "skills", color: "--iris", title: "Skills", text: "Reusable instructions for agents: the aw-* workflow, SOLID, TDD." },
  { id: "knowledge", icon: "knowledge", color: "--rose", title: "Knowledge", text: "Engineering guides indexed for semantic search (RAG)." },
  { id: "context", icon: "book", color: "--gold", title: "Global context", text: "Rules and background every agent receives in every project." },
  { id: "tools", icon: "tools", color: "--love", title: "Tools", text: "Backup and restore of skills and guides." },
];

function Card({ color, index, onClick, className = "", children }) {
  const track = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty("--x", `${e.clientX - r.left}px`);
    e.currentTarget.style.setProperty("--y", `${e.clientY - r.top}px`);
  };
  return (
    <motion.button className={`service-card ${className}`} style={{ "--c": `var(${color})` }}
      initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.04, duration: 0.25 }}
      onMouseMove={track} onClick={onClick}>
      {children}
    </motion.button>
  );
}

export default function LandingView({ repos, projects, version, onOpen, onCreate, onError }) {
  const [counts, setCounts] = useState({});

  useEffect(() => {
    Promise.all([api.skills(), api.guides()])
      .then(([s, g]) => setCounts({ skills: s.length, knowledge: g.length }))
      .catch((e) => onError(e.message));
  }, [version]);

  const badge = (id) => {
    if (id === "repos") return `${repos.length} repos`;
    if (counts[id] != null) return `${counts[id]} ${id === "skills" ? "skills" : "guides"}`;
    return null;
  };

  return (
    <div className="page wide landing">
      <section className="landing-main">
      <h2 className="landing-title">Projects</h2>
      <div className="service-grid centered">
        {projects.map((p, i) => (
          <Card key={p.id} color={PALETTE[p.id % PALETTE.length]} index={i} className={`project-card ${p.status === "ARCHIVED" ? "archived" : ""}`}
            onClick={() => onOpen(`/project/${p.id}`)}>
            <span className="service-title">{p.name}</span>
            <span className="service-text clamp">{p.description || "No description."}</span>
            <span className="row" style={{ gap: 6 }}>
              <span className="badge">{p.repo.name}</span>
              {p.status === "ARCHIVED" && <span className="badge">archived</span>}
            </span>
          </Card>
        ))}
        <Card color="--muted" index={projects.length} className="project-card new-card" onClick={onCreate}>
          <span className="service-icon"><Icon name="plus" size={26} /></span>
          <span className="service-title">New project</span>
        </Card>
      </div>
      </section>

      <section className="landing-bottom">
      <h3 className="landing-title sub">Workspace</h3>
      <div className="service-grid compact">
        {SERVICES.map((s, i) => (
          <Card key={s.id} color={s.color} index={projects.length + 1 + i} onClick={() => onOpen(`/${s.id}`)}>
            <span className="service-icon"><Icon name={s.icon} size={26} /></span>
            <span className="service-title">{s.title}</span>
            <span className="service-text">{s.text}</span>
            {badge(s.id) && <span className="badge">{badge(s.id)}</span>}
          </Card>
        ))}
      </div>
      </section>
    </div>
  );
}
