// Pure terminal output classifier for agent states: "working" | "needs_input" | "done" | null.
// Works across Copilot CLI, Antigravity CLI (agy), Claude Code, and interactive shells.

const ANSI_OSC = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
const ANSI_CSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
const ANSI_ESC = /\x1b[@-Z\\-_]/g;
const CTRL_CHARS = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;

export function stripAnsi(raw) {
  if (!raw) return "";
  const cleaned = String(raw)
    .replace(ANSI_OSC, "")
    .replace(ANSI_CSI, "")
    .replace(ANSI_ESC, "")
    .replace(/\r\n/g, "\n");
  // Handle carriage-return spinner overwrites on the same line: keep last non-empty segment.
  return cleaned
    .split("\n")
    .map((line) => {
      if (!line.includes("\r")) return line;
      const parts = line.split("\r").filter((p) => p.length > 0);
      return parts.length ? parts[parts.length - 1] : "";
    })
    .join("\n")
    .replace(CTRL_CHARS, "");
}

const NEEDS_INPUT_PATTERNS = [
  /\((?:y\/n|n\/y|yes\/no)\)/i,
  /\[(?:y\/n|n\/y|yes\/no)\]/i,
  /\b(?:allow|approve|confirm|permit|grant|authorize)\b[^\n]{0,80}\?/i,
  /\b(?:do you want to|would you like to|shall i|should i|want me to|ready to proceed|proceed|continue)\b[^\n]{0,100}\?/i,
  /\b(?:allow once|allow always|always allow|allow for this session|approve once|approve all)\b/i,
  /\b(?:press enter|hit enter|enter to confirm|space to toggle|use arrow keys|select an option|choose an option)\b/i,
  /\bwaiting for (?:your )?(?:input|confirmation|approval|response|answer)\b/i,
  /\b(?:enter password|passphrase|input required)\b/i,
  /^\s*(?:[›❯>]\s*)?(?:1[.)]\s*)?yes\b.*(?:no|deny|cancel|reject)\b/im,
  /^\s*[?❯›]\s*(?:allow|approve|confirm|select|choose|do you want)/im,
];

const WORKING_PATTERNS = [
  /[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/,
  /\b(?:thinking|reasoning|working|planning|searching|reading|editing|writing|running|executing|analyzing|generating|compiling|installing|indexing|fetching)\b[^\n]{0,40}(?:\.{2,3}|…)/i,
  /\b(?:esc to (?:cancel|interrupt|stop)|ctrl\+c to (?:cancel|interrupt|stop))\b/i,
];

const DONE_PROMPT_PATTERNS = [
  /^\s*[❯›>]\s*$/,
  /^\s*[❯›>]\s*(?:type a message|ask anything|enter a prompt|send a message|what would you like|message\b)/i,
  /\b(?:type a message|ask anything|enter a prompt|send a message|ready for your next|how can i help)\b/i,
  /^\s*(?:[\w.+-]+@[\w.-]+:[^\n$#%]{0,100}|[~\/][\w./-]{0,80})[$#%]\s*$/,
  /^\s*(?:bash|zsh|sh)(?:-[\d.]+)?[$#%]\s*$/,
];

function looksLikeAgentQuestion(line) {
  const s = (line || "").trim();
  if (!s.endsWith("?") || s.length < 10 || s.length > 220) return false;
  if (/https?:\/\/|\?[a-z0-9_]+=|\?\s*:|[{}();=]/i.test(s)) return false;
  if (/^\s*[-*#>`/\\|]/.test(s)) return false;
  const words = s.split(/\s+/).filter(Boolean);
  return words.length >= 3;
}

export function classifyTerminalLines(lines, { cli = "copilot", isClosed = false } = {}) {
  const nonEmpty = (lines || []).map((l) => l.trimEnd()).filter((l) => l.trim().length > 0);
  if (isClosed) return "done";
  if (!nonEmpty.length) return null;

  const tail = nonEmpty.slice(-6).join("\n");
  const lastThree = nonEmpty.slice(-3);
  const lastLine = nonEmpty[nonEmpty.length - 1];

  // 1. Explicit confirmation / permission / interactive selection prompts always win.
  for (const re of NEEDS_INPUT_PATTERNS) {
    if (re.test(tail)) return "needs_input";
  }

  // 2. Explicit idle prompt at the bottom (agent or shell waiting for next command).
  // Check whether the line just above an idle prompt is a direct question from the agent.
  const hasIdlePrompt = lastThree.some((line) => DONE_PROMPT_PATTERNS.some((re) => re.test(line)));
  if (hasIdlePrompt) {
    if (cli !== "shell") {
      const abovePrompt = nonEmpty.slice(-4, -1).filter((l) => !DONE_PROMPT_PATTERNS.some((re) => re.test(l)));
      const prev = abovePrompt[abovePrompt.length - 1];
      if (prev && looksLikeAgentQuestion(prev)) return "needs_input";
    }
    return "done";
  }

  // 3. Direct conversational question on the last line (non-shell CLIs).
  if (cli !== "shell" && looksLikeAgentQuestion(lastLine)) {
    return "needs_input";
  }

  // 4. Still visibly showing active work / spinner / cancel hint.
  const recent = lastThree.join("\n");
  if (WORKING_PATTERNS.some((re) => re.test(recent))) {
    return "working";
  }

  return "done";
}

const MAX_LINES = 30;

export function createTerminalStateTracker() {
  let lines = [];
  let partial = "";

  const reset = () => {
    lines = [];
    partial = "";
  };

  // Returns true if the chunk contained meaningful visible text (not just cursor/ANSI noise).
  const push = (raw) => {
    const clean = stripAnsi(raw);
    if (!clean) return false;
    const hasVisible = clean.replace(/\s+/g, "").length > 0;

    const parts = (partial + clean).split("\n");
    partial = parts.pop() ?? "";
    for (const p of parts) {
      if (p.trim()) lines.push(p);
    }
    if (lines.length > MAX_LINES) {
      lines = lines.slice(-MAX_LINES);
    }
    return hasVisible;
  };

  const snapshot = () => (partial.trim() ? [...lines, partial] : [...lines]);

  const classify = (opts) => classifyTerminalLines(snapshot(), opts);

  return { reset, push, classify, snapshot };
}
