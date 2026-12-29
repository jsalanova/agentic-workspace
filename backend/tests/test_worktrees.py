import os

from app.core.config import settings
from app.modules.workspace import git
from tests.conftest import mk_project, mk_task


def test_parallel_isolated_worktrees_commit_verify_checkpoint_and_cleanup(client):
    pid = mk_project(client, "Parallel", verify="test -f ok.txt")
    # Enable isolated worktrees on the project
    up = client.patch(f"/api/projects/{pid}", json={"use_worktrees": True})
    assert up.status_code == 200 and up.json()["use_worktrees"] is True

    t1 = mk_task(client, pid, title="Task One")
    t2 = mk_task(client, pid, title="Task Two")

    b1 = client.post(f"/api/tasks/{t1}/branch")
    assert b1.status_code == 200, b1.text
    wt1 = b1.json()[0]["worktree_path"]
    assert wt1 and os.path.isdir(wt1)
    # .git inside the worktree MUST use a relative gitdir so Docker & host (macOS/Linux) share it
    dotgit = open(os.path.join(wt1, ".git")).read().strip()
    assert dotgit.startswith("gitdir: ../"), dotgit

    # Second task creates its own parallel worktree without switching the main repo off `main`
    b2 = client.post(f"/api/tasks/{t2}/branch")
    assert b2.status_code == 200, b2.text
    wt2 = b2.json()[0]["worktree_path"]
    assert wt2 and wt2 != wt1 and os.path.isdir(wt2)
    assert git.current_branch(os.path.join(settings.repos_root, "parallel-repo")) == "main"

    # Task detail & agent context expose the isolated worktree path
    detail1 = client.get(f"/api/tasks/{t1}").json()
    assert detail1["use_worktrees"] is True and detail1["repos"][0]["worktree_path"] == wt1
    ctx1 = client.get(f"/api/tasks/{t1}/context").json()
    assert wt1 in ctx1["combined"]

    # Edit files independently in each worktree (plus one overlapping file `shared.txt`)
    with open(os.path.join(wt1, "ok.txt"), "w") as f:
        f.write("from t1\n")
    with open(os.path.join(wt1, "shared.txt"), "w") as f:
        f.write("t1 version\n")
    with open(os.path.join(wt2, "shared.txt"), "w") as f:
        f.write("t2 version\n")

    # Verify runs inside wt1 (passes) while wt2 has no ok.txt (fails)
    v1 = client.post(f"/api/tasks/{t1}/verify").json()
    v2 = client.post(f"/api/tasks/{t2}/verify").json()
    assert v1[0]["exit_code"] == 0 and v2[0]["exit_code"] != 0

    # Checkpoints capture and restore inside wt1
    cp = client.post(f"/api/tasks/{t1}/checkpoints", json={"name": "snap1"})
    assert cp.status_code == 201 and set(cp.json()["repos"][0]["files"]) == {"ok.txt", "shared.txt"}

    # Overlap detection warns both tasks about `shared.txt`
    ov1 = client.get(f"/api/tasks/{t1}/overlaps").json()
    assert len(ov1) == 1 and ov1[0]["other_task_id"] == t2 and ov1[0]["files"] == ["shared.txt"]

    # Cleanup refuses dirty worktree unless force=true
    assert client.delete(f"/api/tasks/{t1}/worktrees").status_code == 409

    # Commit inside wt1 -> clean -> cleanup succeeds while preserving the branch & commits
    repo_id = detail1["repos"][0]["id"]
    c1 = client.post(f"/api/tasks/{t1}/repos/{repo_id}/commit", json={"message": "work in wt1"})
    assert c1.status_code == 201, c1.text
    diff1 = client.get(f"/api/tasks/{t1}/diff").json()
    assert len(diff1[0]["commits"]) == 1 and "+from t1" in diff1[0]["diff"]

    cl = client.delete(f"/api/tasks/{t1}/worktrees")
    assert cl.status_code == 200 and cl.json()["removed"] == 1
    assert not os.path.exists(wt1)
    assert git.branch_exists(os.path.join(settings.repos_root, "parallel-repo"), b1.json()[0]["branch"])

    # Force cleanup removes dirty wt2
    cl2 = client.delete(f"/api/tasks/{t2}/worktrees?force=true")
    assert cl2.status_code == 200 and cl2.json()["removed"] == 1 and not os.path.exists(wt2)


def test_monorepo_worktree_scopes_subfolders(client):
    mono = os.path.join(settings.repos_root, "mono")
    git.ensure_repo(mono)
    for d in ("svc-a", "svc-b"):
        os.makedirs(os.path.join(mono, d))
    a = client.post("/api/repos", json={"name": "svc-a", "path": "mono/svc-a"}).json()["id"]
    b = client.post("/api/repos", json={"name": "svc-b", "path": "mono/svc-b"}).json()["id"]
    pid = mk_project(client, "Mono", repo=a)
    client.patch(f"/api/projects/{pid}", json={"use_worktrees": True})
    tid = mk_task(client, pid, title="Mono task", repo_ids=[b])

    branches = client.post(f"/api/tasks/{tid}/branch").json()
    assert len(branches) == 2
    assert branches[0]["worktree_path"].endswith("/svc-a")
    assert branches[1]["worktree_path"].endswith("/svc-b")
    assert os.path.dirname(branches[0]["worktree_path"]) == os.path.dirname(branches[1]["worktree_path"])


def test_project_worktrees_inventory_prune_and_auto_cleanup_on_done(client):
    pid = mk_project(client, "CleanupProj")
    client.patch(f"/api/projects/{pid}", json={"use_worktrees": True})
    t1 = mk_task(client, pid, title="Finished clean task")
    t2 = mk_task(client, pid, title="Active dirty task")

    wt1 = client.post(f"/api/tasks/{t1}/branch").json()[0]["worktree_path"]
    wt2 = client.post(f"/api/tasks/{t2}/branch").json()[0]["worktree_path"]
    with open(os.path.join(wt2, "wip.txt"), "w") as f:
        f.write("dirty\n")

    inv = client.get(f"/api/projects/{pid}/worktrees").json()
    assert len(inv["items"]) == 2 and inv["total_bytes"] >= 0
    by_task = {i["task_id"]: i for i in inv["items"]}
    assert by_task[t1]["clean"] is True and by_task[t2]["clean"] is False

    # Marking t1 DONE auto-cleans its clean worktree while keeping its branch
    assert client.patch(f"/api/tasks/{t1}/status", json={"status": "DONE"}).status_code == 200
    assert not os.path.exists(wt1)

    # Re-create wt1 to test explicit project prune (skips dirty t2, prunes clean DONE t1)
    wt1 = client.post(f"/api/tasks/{t1}/branch").json()[0]["worktree_path"]
    assert os.path.isdir(wt1)
    pruned = client.post(f"/api/projects/{pid}/worktrees/prune").json()
    assert pruned["removed"] == 1 and not os.path.exists(wt1) and os.path.isdir(wt2)

    # Pruning all_clean skips dirty t2
    pruned2 = client.post(f"/api/projects/{pid}/worktrees/prune?all_clean=true").json()
    assert pruned2["removed"] == 0 and pruned2["skipped_dirty"] == 1 and os.path.isdir(wt2)
