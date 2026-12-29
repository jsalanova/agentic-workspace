import test from "node:test";
import assert from "node:assert/strict";
import { stripAnsi, classifyTerminalLines, createTerminalStateTracker } from "./terminalState.js";

test("stripAnsi removes CSI, OSC, and resolves carriage-return spinners", () => {
  const raw = "\x1b]0;copilot\x07\x1b[32m⠋ Thinking...\r⠙ Thinking...\r✓ Done\x1b[0m\r\n";
  assert.equal(stripAnsi(raw), "✓ Done\n");
});

test("detects confirmation and permission prompts as needs_input", () => {
  const cases = [
    ["Allow tool `run_command` to execute `git status`? [y/N]"],
    ["Do you want to apply these changes to app.py? (y/n)"],
    ["Select an option:", "❯ 1. Yes, allow once", "  2. Always allow", "  3. Deny"],
    ["Press Enter to confirm or Esc to cancel"],
    ["Waiting for your approval to continue"],
  ];
  for (const lines of cases) {
    assert.equal(classifyTerminalLines(lines, { cli: "copilot" }), "needs_input", `Failed for: ${lines.join(" | ")}`);
  }
});

test("detects conversational agent question before idle prompt as needs_input", () => {
  const lines = [
    "I found two possible migrations for this table.",
    "Which approach do you prefer for handling existing rows?",
    "❯ ",
  ];
  assert.equal(classifyTerminalLines(lines, { cli: "agy" }), "needs_input");
});

test("does not mistake URLs or ternary code for agent questions", () => {
  const lines = [
    "Updated endpoint http://localhost:8000/api/tasks?archived=true",
    "const ok = ready ? true : false;",
    "❯ ",
  ];
  assert.equal(classifyTerminalLines(lines, { cli: "copilot" }), "done");
});

test("detects idle agent and shell prompts as done", () => {
  assert.equal(classifyTerminalLines(["All 80 tests passed.", "❯ "], { cli: "copilot" }), "done");
  assert.equal(classifyTerminalLines(["Completed edits.", "› Type a message"], { cli: "agy" }), "done");
  assert.equal(classifyTerminalLines(["file1.txt  file2.txt", "user@host:~/Dev/Engineer$ "], { cli: "shell" }), "done");
  assert.equal(classifyTerminalLines(["anything"], { cli: "copilot", isClosed: true }), "done");
});

test("detects active work spinners and thinking banners", () => {
  assert.equal(classifyTerminalLines(["⠋ Thinking... (esc to cancel)"], { cli: "claude" }), "working");
  assert.equal(classifyTerminalLines(["Searching codebase…"], { cli: "agy" }), "working");
});

test("tracker maintains rolling buffer and ignores ANSI-only noise", () => {
  const tracker = createTerminalStateTracker();
  assert.equal(tracker.push("\x1b[?25h\x1b[?25l"), false);
  assert.equal(tracker.push("\x1b[36m⠋ Reading files...\x1b[0m\n"), true);
  assert.equal(tracker.classify({ cli: "agy" }), "working");
  assert.equal(tracker.push("Updated 3 files.\nAll tests pass.\n❯ "), true);
  assert.equal(tracker.classify({ cli: "agy" }), "done");
});
