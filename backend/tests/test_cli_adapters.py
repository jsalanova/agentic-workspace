import json
import sys
from pathlib import Path

HOST_DIR = Path(__file__).resolve().parents[2] / "host"
if str(HOST_DIR) not in sys.path:
    sys.path.insert(0, str(HOST_DIR))

import cli_adapters as ca


def test_build_argv_agy_executor_and_readonly():
    argv_exec = ca.build_argv(
        cli="agy", binary="/usr/bin/agy", mode="executor",
        extra_dirs=["/repos/b"], shots_dir="/tmp/shots",
        model="gemini-4-neon-high", effort="high", credits="50",
        prompt="do work", cli_session="", resumable=False,
    )
    assert argv_exec[:5] == ["/usr/bin/agy", "--add-dir", "/repos/b", "--add-dir", "/tmp/shots"]
    assert ["--model", "gemini-4-neon-high"] == argv_exec[5:7]
    assert ["--effort", "high"] == argv_exec[7:9]
    assert ["--mode", "auto"] == argv_exec[9:11]
    assert argv_exec[11] == "--settings"
    settings = json.loads(argv_exec[12])
    assert "command(aw)" in settings["permissions"]["allow"]
    assert "command(git push)" in settings["permissions"]["deny"]
    assert "command(git commit)" not in settings["permissions"]["deny"]
    assert argv_exec[13:] == ["-i", "do work"]

    # Read-only mode: uses --mode plan, blocks git commit, drops unsupported `minimal` effort, resumes by --conversation
    argv_plan = ca.build_argv(
        cli="agy", binary="/usr/bin/agy", mode="planner",
        extra_dirs=[], shots_dir=None,
        model="", effort="minimal", credits="",
        prompt="ignored on resume", cli_session="726b7111-6e15-4d84-8009-69684f7de48c", resumable=True,
    )
    assert "--effort" not in argv_plan
    assert "--mode" in argv_plan and argv_plan[argv_plan.index("--mode") + 1] == "plan"
    plan_settings = json.loads(argv_plan[argv_plan.index("--settings") + 1])
    assert "command(git commit)" in plan_settings["permissions"]["deny"]
    assert argv_plan[-2:] == ["--conversation", "726b7111-6e15-4d84-8009-69684f7de48c"]


def test_build_argv_copilot_and_claude_preserved():
    cop = ca.build_argv(
        cli="copilot", binary="copilot", mode="executor",
        extra_dirs=[], shots_dir="/tmp/shots",
        model="auto", effort="low", credits="25",
        prompt="hi", cli_session="11111111-2222-3333-4444-555555555555", resumable=False,
    )
    assert "--model=auto" in cop and "--reasoning-effort=low" in cop and "--max-ai-credits=25" in cop
    assert "--allow-tool=shell(aw:*)" in cop and "--session-id=11111111-2222-3333-4444-555555555555" in cop
    assert cop[-2:] == ["-i", "hi"]

    cl = ca.build_argv(
        cli="claude", binary="claude", mode="planner",
        extra_dirs=[], shots_dir=None, model="sonnet", effort="high", credits="10",
        prompt="plan", cli_session="11111111-2222-3333-4444-555555555555", resumable=True,
    )
    assert cl == ["claude", "--model=sonnet", "--resume", "11111111-2222-3333-4444-555555555555"]


def test_parse_agy_models_and_usage():
    raw_models = (
        "\r⠋ Fetching available models...\r"
        "gemini-4-neon-high\tGemini Neon (High)\n"
        "gemini-pro-orchestrator-neon  Orchestrator (Neon)\n"
        "claude-sonnet-5-5-high\tClaude Sonnet 5.5 (High)\n"
        "gemini-4-neon-high\tDuplicate\n"
    )
    parsed = ca.parse_agy_models(raw_models)
    assert [m["model_id"] for m in parsed] == [
        "gemini-4-neon-high", "gemini-pro-orchestrator-neon", "claude-sonnet-5-5-high"
    ]
    assert [m["category"] for m in parsed] == ["Gemini", "Orchestrator", "Claude"]

    raw_usage = json.dumps({
        "status": "SUCCESS",
        "command": {"name": "usage", "data": {
            "description": "Quota info",
            "groups": [{
                "name": "Gemini Models",
                "description": "All Gemini",
                "buckets": [
                    {"id": "gemini-weekly", "name": "Weekly Limit Remaining", "window": "weekly",
                     "remaining_fraction": 0.7, "reset_time": "2027-01-03T19:10:44Z"},
                ],
            }],
        }},
    })
    quota = ca.parse_agy_usage(raw_usage)
    assert quota["groups"][0]["name"] == "Gemini Models"
    assert quota["groups"][0]["buckets"][0]["remaining_fraction"] == 0.7


def test_cli_session_exists_agy(tmp_path):
    sid = "726b7111-6e15-4d84-8009-69684f7de48c"
    assert ca.cli_session_exists("agy", sid, home=tmp_path) is False
    (tmp_path / ".gemini" / "antigravity-cli" / "brain" / sid).mkdir(parents=True)
    assert ca.cli_session_exists("agy", sid, home=tmp_path) is True
    assert sid in ca.agy_brain_ids(home=tmp_path)


def test_parse_copilot_models_v129_and_legacy():
    import terminal_bridge as tb

    v129_screen = """
                                   Context    Reasoning   Status
      Recent models
      GPT-6.3 Astra                272K       Medium
      Claude Sonnet 5.5 (default)  200K       Medium
      Local and self-hosted
      qwen3.6:27b-q4_K_M           262K       —           Discovered
      Recommended models
      MAI Code 2 *                 922K       Medium
      Other models
      Claude Sonnet 5 ✓            200K       Medium
      Claude Fable 5.2             1M         Medium
      Claude Haiku 4.5 ! Retiring  128K       —
      Unavailable models
      claude-opus-4.8              —          —
    """
    models = tb.parse_copilot_models(v129_screen)
    by_id = {m["model_id"]: m for m in models}
    assert "auto" in by_id
    assert by_id["gpt-6.3-astra"]["category"] == "Recent"
    assert by_id["claude-sonnet-5.5"]["label"] == "Claude Sonnet 5.5"
    assert by_id["qwen3.6:27b-q4_K_M"]["category"] == "Local"
    assert by_id["mai-code-2"]["label"] == "MAI Code 2"
    assert by_id["claude-sonnet-5"]["label"] == "Claude Sonnet 5"
    assert by_id["claude-fable-5.2"]["category"] == "Other"
    assert by_id["claude-haiku-4.5"]["label"] == "Claude Haiku 4.5"
    assert "claude-opus-4.8" not in by_id


def test_parse_copilot_plan_locale_separators():
    import terminal_bridge as tb

    assert tb.parse_copilot_plan("Plan  5,700 / 20,000 AIC") == {"used": 5700, "limit": 20000}
    assert tb.parse_copilot_plan("Plan  20.000 / 20.000 AIC") == {"used": 20000, "limit": 20000}
    assert tb.parse_copilot_plan("Plan  123 / 300 AIC") == {"used": 123, "limit": 300}
