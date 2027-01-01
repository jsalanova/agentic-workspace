"""Learning Loop: extract grounded retrospective proposals from a task's history for human approval."""
from datetime import datetime, timezone
from typing import List

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.modules.kanban import schemas
from app.modules.kanban.models import Subtask, SubtaskNote, Task, TaskNote
from app.modules.knowledge import service as knowledge
from app.modules.repos.models import Repo
from app.modules.workspace.models import AIReview, CommandRun


def _tail(text: str, max_chars: int = 420) -> str:
    lines = [ln.rstrip() for ln in (text or "").splitlines() if ln.strip()]
    joined = "\n".join(lines[-8:])
    return joined if len(joined) <= max_chars else "…\n" + joined[-max_chars:]


def extract_learnings(db: Session, task: Task) -> List[schemas.LearningProposal]:
    """Analyze verify failures, review comments, AI findings, blockers, and journal notes into actionable proposals."""
    proposals: List[schemas.LearningProposal] = []
    project_name = task.project.name
    repo_names = {r.id: r.name for r in db.scalars(select(Repo))}

    # 1. Verification failures (grouped by repo + command)
    failed_runs = list(db.scalars(
        select(CommandRun)
        .where(CommandRun.task_id == task.id, CommandRun.kind == "verify", CommandRun.exit_code != 0)
        .order_by(CommandRun.id.desc())
    ))
    seen_verify = set()
    for run in failed_runs:
        key = (run.repo_id, run.command)
        if key in seen_verify:
            continue
        seen_verify.add(key)
        rname = repo_names.get(run.repo_id, "repo")
        tail = _tail(run.output)
        proposals.append(schemas.LearningProposal(
            id="verify-{}".format(run.id),
            source="verify_failure",
            target="guide",
            title="{}: Pitfall — {} verification failure".format(project_name, rname),
            content=(
                "# Verification Pitfall ({repo})\n\n"
                "Observed during Task #{tid} (*{title}*).\n\n"
                "## Failing command\n```bash\n{cmd}\n```\n\n"
                "## Error excerpt\n```\n{tail}\n```\n\n"
                "## Agent checklist\n- Check the root cause above before moving subtasks to `IN_REVIEW`.\n"
            ).format(repo=rname, tid=task.id, title=task.title, cmd=run.command, tail=tail or "(no output)"),
            evidence="Verify command failed (exit {}) in {}".format(run.exit_code, rname),
        ))

    # 2. Discarded approaches & architectural decisions from task journal
    journal = list(db.scalars(select(TaskNote).where(TaskNote.task_id == task.id).order_by(TaskNote.id)))
    for note in journal:
        if note.kind not in ("discarded", "decision"):
            continue
        first_line = (note.content or "").strip().splitlines()[0][:80]
        is_discarded = note.kind == "discarded"
        proposals.append(schemas.LearningProposal(
            id="journal-{}".format(note.id),
            source=note.kind,
            target="project_context",
            title=("Avoid: " if is_discarded else "Decision: ") + first_line,
            content=(
                "### {prefix}: {head}\n"
                "_From Task #{tid} ({title})_\n\n"
                "{body}\n"
            ).format(
                prefix="Discarded approach" if is_discarded else "Architectural decision",
                head=first_line,
                tid=task.id,
                title=task.title,
                body=(note.content or "").strip(),
            ),
            evidence="Task journal ({}) by {}".format(note.kind, note.author),
        ))

    # 3. Human code review feedback / change requests
    subtasks = list(db.scalars(select(Subtask).where(Subtask.task_id == task.id).order_by(Subtask.id)))
    subtask_map = {s.id: s for s in subtasks}
    if subtask_map:
        notes = list(db.scalars(
            select(SubtaskNote)
            .where(SubtaskNote.subtask_id.in_(list(subtask_map.keys())))
            .order_by(SubtaskNote.id)
        ))
        review_items = [
            n for n in notes
            if n.review_anchor or (n.content or "").startswith("Changes requested:")
        ]
        if review_items:
            bullets = "\n".join("- {}".format(" ".join((n.content or "").split())) for n in review_items[:12])
            proposals.append(schemas.LearningProposal(
                id="review-feedback-{}".format(task.id),
                source="review",
                target="project_context",
                title="Review conventions from Task #{}".format(task.id),
                content=(
                    "### Code review lessons (Task #{tid}: {title})\n"
                    "{bullets}\n"
                ).format(tid=task.id, title=task.title, bullets=bullets),
                evidence="{} human review comment(s) / change requests".format(len(review_items)),
            ))

    # 4. Accepted / created AI Review findings
    review = db.get(AIReview, task.id)
    if review and review.findings:
        accepted = [f for f in review.findings if f.get("state") == "created"]
        if accepted:
            body_lines = []
            for f in accepted[:10]:
                body_lines.append("- **[{}] {}**: {}\n  - Criterion: {}".format(
                    f.get("severity", "MEDIUM"), f.get("title", ""), f.get("detail", ""), f.get("criterion", "")
                ))
            proposals.append(schemas.LearningProposal(
                id="ai-review-{}".format(review.report_id),
                source="ai_finding",
                target="guide",
                title="{}: Code Review Checklist — Task #{}".format(project_name, task.id),
                content=(
                    "# Code Review Findings (Task #{tid}: {title})\n\n"
                    "## Agent checklist\n{items}\n"
                ).format(tid=task.id, title=task.title, items="\n".join(body_lines)),
                evidence="{} accepted AI review finding(s)".format(len(accepted)),
            ))

    # 5. Blocked subtasks (operational / dependency insights)
    blockers = [s for s in subtasks if s.blocked_reason]
    if blockers:
        bullets = "\n".join("- **#{} {}**: {}".format(s.id, s.title, s.blocked_reason) for s in blockers)
        proposals.append(schemas.LearningProposal(
            id="blockers-{}".format(task.id),
            source="blocker",
            target="project_context",
            title="Blockers & gotchas from Task #{}".format(task.id),
            content="### Operational gotchas (Task #{tid})\n{bullets}\n".format(tid=task.id, bullets=bullets),
            evidence="{} blocked subtask(s)".format(len(blockers)),
        ))

    return proposals


def apply_learning(db: Session, task: Task, data: schemas.LearningApplyIn) -> schemas.LearningApplyOut:
    """Promote one human-approved learning into a Knowledge Guide or Project Context."""
    title = data.title.strip()
    content = data.content.strip()
    if data.target == "guide":
        pid = task.project_id if data.scope == "project" else None
        guide = knowledge.create_guide(db, title=title, content=content, project_id=pid)
        db.add(TaskNote(
            task_id=task.id,
            kind="achieved",
            author="human",
            content="Promoted learning to {} guide #{}: {}".format(data.scope, guide.id, guide.title),
        ))
        db.commit()
        return schemas.LearningApplyOut(target="guide", guide_id=guide.id, message="Saved guide '{}'.".format(guide.title))

    # Append to project context_md
    project = task.project
    date_tag = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    addition = "\n\n<!-- learning:task-{} ({}) -->\n{}".format(task.id, date_tag, content)
    project.context_md = ((project.context_md or "").rstrip() + addition).lstrip("\n") + "\n"
    db.add(TaskNote(
        task_id=task.id,
        kind="achieved",
        author="human",
        content="Appended learning '{}' to project context.".format(title),
    ))
    db.commit()
    knowledge.on_project_context_written(project)
    return schemas.LearningApplyOut(target="project_context", message="Appended '{}' to project context.".format(title))
