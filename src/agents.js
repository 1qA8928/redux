// Agent adapters: one launch shape per CLI. All verified against vendor docs:
// - claude: `claude -p "<prompt>" --output-format json` (is_error in result)
// - codex:  `codex exec --json -s workspace-write "<prompt>"`
// - muse:   `muse exec --json --disable-approval --prompt-file <file>`
// - command: generic, args may contain {prompt} / {promptFile} placeholders
//            (use for Antigravity `agy` and any future CLI).

export function buildCommand(agent, { prompt, promptFile }) {
  const command = agent.command;
  const extra = agent.args || [];
  switch (agent.kind) {
    case "claude":
      return { command, args: ["-p", prompt, "--output-format", "json", ...extra], stdin: null };
    case "codex":
      return { command, args: ["exec", "--json", "-s", agent.sandbox || "workspace-write", prompt, ...extra], stdin: null };
    case "muse":
      return { command, args: ["exec", "--json", "--disable-approval", "--prompt-file", promptFile, ...extra], stdin: null };
    case "command": {
      const via = agent.prompt_via || "arg";
      const fill = (a) => a.replace("{promptFile}", promptFile).replace("{prompt}", prompt);
      const args = extra.map(fill);
      if (via === "arg" && !args.some((a) => a.includes(prompt))) args.push(prompt);
      return { command, args, stdin: via === "stdin" ? prompt : null };
    }
    default:
      throw new Error(`Unknown agent kind "${agent.kind}" for agent "${agent.name}"`);
  }
}

// Claude's --output-format json result carries is_error; JSONL modes
// (codex --json, muse --json) carry error events. Extract a boolean
// error flag when the output is machine-readable, else null.
export function structuredIsError(output = "") {
  const trimmed = output.trim();
  if (!trimmed) return null;
  try {
    const j = JSON.parse(trimmed);
    if (typeof j.is_error === "boolean") return j.is_error;
  } catch { /* fall through to JSONL scan */ }
  let sawError = false, sawAny = false;
  for (const line of trimmed.split(/\r?\n/)) {
    try {
      const j = JSON.parse(line);
      sawAny = true;
      const s = JSON.stringify(j).toLowerCase();
      if (j.type === "error" || j.is_error === true || /"error"\s*:\s*\{/.test(JSON.stringify(j))) sawError = true;
      if (s.includes("usage_limit") || s.includes("rate_limit")) sawError = true;
    } catch { /* not JSON */ }
  }
  return sawAny ? sawError : null;
}
