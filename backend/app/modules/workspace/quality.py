"""Task-level evidence for the project's subtask approval rules."""
from sqlalchemy.orm import Session

from app.modules.kanban.models import Task
from app.modules.kanban.schemas import QualityRules
from app.modules.kanban.service import Conflict, task_repos
from app.modules.workspace import ai_review, service
from app.modules.workspace.models import AIReview


def _verification(db: Session, task: Task) -> list:
    issues = []
    branches = service._branches(db, task)
    for repo in task_repos(db, task):
        last = service.last_verification(db, task.id, repo.id)
        if not repo.verify_command:
            problem = "no verification command configured"
        elif not last or last.command != repo.verify_command:
            problem = "current command has not run"
        elif last.exit_code != 0:
            problem = f"last run failed (exit {last.exit_code})"
        elif not last.worktree_digest:
            problem = "no stable snapshot; check the task branch and verify again"
        else:
            with service.repo_lock(repo):
                current = service.verification_digest(repo, branches.get(repo.id))
            if current == last.worktree_digest:
                continue
            problem = "changes since verification; verify again" if current else "cannot confirm the task worktree"
        issues.append(f"{repo.name}: {problem}")
    return issues


def _review(db: Session, task: Task, report: AIReview | None, repos: list | None) -> list:
    if not report:
        return ["No AI review published."]
    if report.partial:
        return ["The last report covered only part of the diff."]
    if not report.diff_digest:
        return ["The report has no recorded snapshot. Run AI Review again."]
    if repos is None:
        repos = service.review(db, task)
    if ai_review.incomplete(repos):
        return ["The current diff is incomplete or unavailable."]
    if ai_review.diff_digest(repos) != report.diff_digest:
        return ["The diff changed. Run AI Review again."]
    return []


def evaluate(db: Session, task: Task, repos: list | None = None, required_only: bool = False) -> dict:
    rules = QualityRules.model_validate(task.project.quality_rules or {})
    report = db.get(AIReview, task.id)
    gates = []
    for key, mode in rules.model_dump().items():
        if mode == "disabled" or (required_only and mode != "required"):
            continue
        if key == "verification":
            issues = _verification(db, task)
        elif key == "ai_review":
            issues = _review(db, task, report, repos)
        else:
            pending = sum(f["state"] == "open" and f["severity"] in ("HIGH", "CRITICAL")
                          for f in (report.findings if report else []))
            issues = [f"Open critical/high findings: {pending}. Dismiss or convert to subtasks."] if pending else []
        gates.append({"key": key, "mode": mode, "issues": issues})
    blockers = [issue for gate in gates if gate["mode"] == "required" for issue in gate["issues"]]
    return {"gates": gates, "blockers": blockers}


def require_approval(db: Session, task: Task) -> None:
    blockers = evaluate(db, task, required_only=True)["blockers"]
    if blockers:
        raise Conflict("Approval blocked by project quality rules:\n" + "\n".join(blockers))
