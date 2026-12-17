"""Publish a task-scoped diff review and apply explicit human decisions."""
import hashlib
import json
import uuid
from datetime import datetime, timezone

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy.orm.exc import StaleDataError

from app.modules.kanban import service as kanban
from app.modules.kanban.models import Priority, Task
from app.modules.kanban.schemas import SubtaskCreate
from app.modules.workspace import schemas, service
from app.modules.workspace.models import AIReview


def diff_digest(repos: list) -> str:
    # Unlike the publication token, this must stay stable across reports and triage decisions.
    identity = [(r["repo_id"], r.get("base"), r.get("branch"), [f["revision"] for f in r["files"]]) for r in repos]
    return hashlib.sha256(json.dumps(identity).encode()).hexdigest()


def incomplete(repos: list) -> bool:
    return any(r.get("truncated") or r.get("error") or not r.get("branch") for r in repos)


def review_input(db: Session, task: Task) -> dict:
    repos = service.review(db, task)
    files = [{"repo_id": r["repo_id"], "repo": r["name"], **f} for r in repos for f in r["files"]]
    if not files:
        raise kanban.Conflict("No task diff available. Check the task branches and refresh Review.")
    partial = incomplete(repos)
    digest = diff_digest(repos)
    previous = db.get(AIReview, task.id)
    # Include the previous report so a second concurrent reviewer cannot replace a newer report.
    identity = [task.id, previous.report_id if previous else None, partial, digest]
    snapshot = hashlib.sha256(json.dumps(identity).encode()).hexdigest()
    return {"snapshot": snapshot, "diff_digest": digest, "partial": partial, "files": files}


def latest(db: Session, task: Task):
    report = db.get(AIReview, task.id)
    if not report:
        return None
    return {"report_id": report.report_id, "created_at": report.created_at, "partial": report.partial,
            "findings": report.findings}


def _commit(db: Session) -> None:
    try:
        db.commit()
    except (StaleDataError, IntegrityError) as e:
        db.rollback()
        raise kanban.Conflict("The review changed. Refresh before retrying.") from e


def publish(db: Session, task: Task, data: schemas.ReviewReportIn) -> dict:
    report = db.get(AIReview, task.id)
    source = review_input(db, task)
    if source["snapshot"] != data.snapshot:
        raise kanban.Conflict("The diff or report changed. Run aw review-diff and review the current changes.")
    findings = []
    for item in data.findings:
        if item.file > len(source["files"]):
            raise kanban.Conflict(f"Unknown review file #{item.file}.")
        file = source["files"][item.file - 1]
        side = "old" if item.line < 0 else "new"
        if not any(row[side] == abs(item.line) and (side == "new" or row["new"] is None) for row in file["rows"]):
            raise kanban.Conflict(f"Line {item.line} is not in the diff for {file['path']}.")
        findings.append({"title": item.title.strip(), "detail": item.detail.strip(), "criterion": item.criterion.strip(),
                         "severity": item.severity.value, "state": "open", "repo": file["repo"],
                         "anchor": {"repo_id": file["repo_id"], "path": file["path"], "revision": file["revision"],
                                    "line": abs(item.line), "side": side}})
    findings.sort(key=lambda f: kanban.PRIORITY_ORDER[Priority(f["severity"])])
    if not report:
        report = AIReview(task_id=task.id)
        db.add(report)
    report.report_id = uuid.uuid4().hex
    report.diff_digest = source["diff_digest"]
    report.findings = findings
    report.partial = source["partial"]
    report.created_at = datetime.now(timezone.utc).replace(tzinfo=None)
    _commit(db)
    return latest(db, task)


def decide(db: Session, task: Task, index: int, decision: schemas.FindingDecision) -> dict:
    report = db.get(AIReview, task.id)
    if not report or report.report_id != decision.report_id or not 0 <= index < len(report.findings):
        raise kanban.Conflict("This finding is no longer available. Refresh Review.")
    findings = list(report.findings)
    item = findings[index]
    if item["state"] != "open":
        raise kanban.Conflict("This finding was already handled.")
    if decision.action == "dismiss":
        findings[index] = dict(item, state="dismissed")
    else:
        a = item["anchor"]
        files = review_input(db, task)["files"]
        if not any(f["repo_id"] == a["repo_id"] and f["revision"] == a["revision"] and f["path"] == a["path"]
                   for f in files):
            raise kanban.Conflict("The file changed since the review. Refresh the diff and review it again.")
        location = f"{item['repo']}/{a['path']}:{a['line']} ({a['side']})"
        subtask = kanban.prepare_subtask(db, task, SubtaskCreate(
            title=f"[review] {item['title']}", description=f"{location}\n\n{item['detail']}",
            priority=Priority(item["severity"]), acceptance_criteria=[item["criterion"]]))
        findings[index] = dict(item, state="created", subtask_id=subtask.id)
    report.findings = findings
    _commit(db)
    return latest(db, task)
