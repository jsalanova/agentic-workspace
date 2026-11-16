"""Derived views of an initiative: Mermaid roadmap, document gaps and exports (Markdown, Jira wiki)."""
import re
from typing import Dict, List

from sqlalchemy.orm import Session

from app.modules.initiatives import service
from app.modules.initiatives.models import Initiative
from app.modules.kanban.models import TaskStatus

PLACEHOLDER = re.compile(r"\b(TBD|TODO|TBC|FIXME|XXX)\b|\?\?\?|\[\s*\]\s*$", re.I | re.M)


def _label(text: str) -> str:
    return re.sub(r"[:;#\n]", " ", text).strip()[:60] or "-"


def roadmap(db: Session, i: Initiative) -> str:
    """Mermaid gantt of the epics with dates; epics without start or target date are left out."""
    by_epic = service._tasks_of(db, [e.id for e in i.epics])
    lines = ["gantt", "    title " + _label(i.name), "    dateFormat YYYY-MM-DD", "    axisFormat %d %b"]
    n = 0
    for e in i.epics:
        start, end = e.start_date or i.start_date, e.target_date
        if not (start and end) or end < start:
            continue
        p = service._progress(by_epic[e.id])
        state = "done, " if p.total and p.done == p.total else ("active, " if p.done else "")
        lines.append("    {} ({}%) :{}e{}, {}, {}".format(_label(e.name), p.percent, state, e.id, start, end))
        n += 1
    if i.target_date:
        lines.append("    section Milestones")
        lines.append("    Target :milestone, m1, {}, 0d".format(i.target_date))
    return "\n".join(lines) if n else ""


def gaps(db: Session, i: Initiative) -> List[Dict]:
    out: List[Dict] = []

    def add(severity: str, message: str, section_id=None):
        out.append({"severity": severity, "message": message, "section_id": section_id})

    if not i.summary.strip():
        add("warn", "The initiative has no summary.")
    if not i.ticket:
        add("info", "No Jira ticket linked.")
    if not i.target_date:
        add("warn", "No target date.")
    if not i.epics:
        add("warn", "No epics yet: the roadmap and progress cannot be derived.")
    for e in i.epics:
        if not (e.start_date or i.start_date) or not e.target_date:
            add("info", "Epic «{}» has no dates, so it is not in the roadmap.".format(e.name))
    for s in i.sections:
        text = s.content.strip()
        if s.draft:
            add("info", "«{}» has a draft awaiting approval.".format(s.title), s.id)
        if not text:
            add("warn", "«{}» is empty.".format(s.title), s.id)
        elif PLACEHOLDER.search(text):
            add("warn", "«{}» still has TBD/TODO markers.".format(s.title), s.id)
        elif len(text) < 80:
            add("info", "«{}» is very short.".format(s.title), s.id)
    return out


def to_markdown(db: Session, i: Initiative) -> str:
    by_epic = service._tasks_of(db, [e.id for e in i.epics])
    prog = service._initiative_out(i, by_epic)["progress"]
    pct = i.progress_override if i.progress_override is not None else prog.percent
    out = ["# " + i.name, ""]
    out += ["| | |", "|---|---|", "| Stage | {} |".format(i.stage), "| Jira | {} |".format(i.ticket or "-"),
            "| Start | {} |".format(i.start_date or "-"), "| Target | {} |".format(i.target_date or "-"),
            "| Progress | {}% |".format(pct), ""]
    if i.summary.strip():
        out += [i.summary.strip(), ""]
    for s in i.sections:
        if s.content.strip():
            out += ["## " + s.title, "", s.content.strip(), ""]
    chart = roadmap(db, i)
    if chart:
        out += ["## Roadmap", "", "```mermaid", chart, "```", ""]
    if i.epics:
        out += ["## Epics", "", "| Epic | Progress | Target |", "|---|---|---|"]
        for e in i.epics:
            p = service._progress(by_epic[e.id])
            out.append("| {} | {}/{} ({}%) | {} |".format(e.name.replace("|", "/"), p.done, p.total, p.percent, e.target_date or "-"))
        out.append("")
    return "\n".join(out).rstrip() + "\n"


def _inline(t: str) -> str:
    t = re.sub(r"`([^`]+)`", r"{{\1}}", t)
    t = re.sub(r"\*\*(.+?)\*\*", r"*\1*", t)
    t = re.sub(r"(?<![\w*])_(.+?)_(?![\w*])", r"_\1_", t)
    return re.sub(r"\[([^\]]+)\]\(([^)]+)\)", r"[\1|\2]", t)


def to_jira(markdown: str) -> str:
    """Markdown -> Jira wiki markup for the constructs the documents use (headings, lists, tables, code, links)."""
    out, in_code = [], False
    for line in markdown.split("\n"):
        m = re.match(r"^```(\w*)", line)
        if m:
            out.append("{code}" if in_code else ("{code:%s}" % m.group(1) if m.group(1) else "{code}"))
            in_code = not in_code
            continue
        if in_code:
            out.append(line)
            continue
        if re.match(r"^\|[\s:|-]+\|$", line):
            continue
        if line.startswith("|"):
            cells = [c.strip() for c in line.strip().strip("|").split("|")]
            first_row = not out or not out[-1].startswith("|")
            nxt_header = first_row
            out.append(("||" + "||".join(_inline(c) or " " for c in cells) + "||") if nxt_header
                       else "|" + "|".join(_inline(c) or " " for c in cells) + "|")
            continue
        h = re.match(r"^(#{1,6})\s+(.*)", line)
        if h:
            out.append("h{}. {}".format(len(h.group(1)), _inline(h.group(2))))
            continue
        b = re.match(r"^(\s*)([-*+]|\d+\.)\s+(.*)", line)
        if b:
            depth = len(b.group(1)) // 2 + 1
            out.append(("#" if b.group(2)[0].isdigit() else "*") * depth + " " + _inline(b.group(3)))
            continue
        out.append(_inline(line))
    return "\n".join(out)
