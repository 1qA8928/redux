// relay.toml loader. Intentionally a small TOML subset (strings, numbers,
// booleans, string arrays, [tables], [[array-tables]], comments) so relay
// has zero dependencies and runs anywhere Node runs.
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

export const DEFAULT_AGENTS = [
  { name: "claude", kind: "claude", command: "claude", enabled: true },
  { name: "codex", kind: "codex", command: "codex", enabled: true },
  { name: "muse", kind: "muse", command: "muse", enabled: true },
  // Gemini CLI stopped serving personal Google accounts on 2026-06-18;
  // those users moved to Antigravity CLI (`agy`). Disabled until configured.
  { name: "antigravity", kind: "command", command: "agy", args: ["{prompt}"], enabled: false },
];

export function defaultConfig(goal = "") {
  return {
    goal: goal || "Describe the goal in HANDOFF.md",
    branch: "relay/main",
    verify_command: "",
    max_rounds: 3,
    poll_interval_secs: 300,
    snapshot_on_exit: true,
    agents: DEFAULT_AGENTS.map((a) => ({ ...a })),
  };
}

function stripComment(line) {
  let inStr = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') inStr = !inStr;
    if (line[i] === "#" && !inStr) return line.slice(0, i).trim();
  }
  return line.trim();
}

function parseValue(raw) {
  const v = raw.trim();
  if (v.startsWith("[") && v.endsWith("]")) {
    const inner = v.slice(1, -1).trim();
    if (!inner) return [];
    return inner.split(",").map((s) => parseValue(s));
  }
  if (v.startsWith('"') && v.endsWith('"')) return v.slice(1, -1);
  if (v === "true") return true;
  if (v === "false") return false;
  if (/^-?\d+$/.test(v)) return parseInt(v, 10);
  if (/^-?\d*\.\d+$/.test(v)) return parseFloat(v);
  throw new Error(`Unsupported TOML value: ${v}`);
}

export function parseToml(text) {
  const root = {};
  let current = root;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = stripComment(rawLine);
    if (!line) continue;
    if (line.startsWith("[[") && line.endsWith("]]")) {
      const key = line.slice(2, -2).trim();
      if (!Array.isArray(root[key])) root[key] = [];
      const item = {};
      root[key].push(item);
      current = item;
    } else if (line.startsWith("[") && line.endsWith("]")) {
      const key = line.slice(1, -1).trim();
      root[key] = {};
      current = root[key];
    } else {
      const eq = line.indexOf("=");
      if (eq === -1) throw new Error(`Bad TOML line: ${rawLine}`);
      current[line.slice(0, eq).trim()] = parseValue(line.slice(eq + 1));
    }
  }
  return root;
}

export function toToml(cfg) {
  const q = (s) => JSON.stringify(String(s));
  let out = "";
  out += `# relay orchestrator config\n`;
  out += `goal = ${q(cfg.goal)}\n`;
  out += `branch = ${q(cfg.branch)}\n`;
  out += `verify_command = ${q(cfg.verify_command || "")}\n`;
  out += `max_rounds = ${cfg.max_rounds}\n`;
  out += `poll_interval_secs = ${cfg.poll_interval_secs}\n`;
  out += `snapshot_on_exit = ${cfg.snapshot_on_exit}\n`;
  for (const a of cfg.agents) {
    out += `\n[[agents]]\n`;
    out += `name = ${q(a.name)}\nkind = ${q(a.kind)}\ncommand = ${q(a.command)}\n`;
    if (a.args) out += `args = [${a.args.map(q).join(", ")}]\n`;
    if (a.prompt_via) out += `prompt_via = ${q(a.prompt_via)}\n`;
    out += `enabled = ${a.enabled === false ? "false" : "true"}\n`;
  }
  return out;
}

export function loadConfig(repoDir, configPath) {
  const path = configPath ? join(repoDir, configPath) : join(repoDir, "relay.toml");
  if (!existsSync(path)) return { config: defaultConfig(), path, exists: false };
  const config = { ...defaultConfig(), ...parseToml(readFileSync(path, "utf8")) };
  config.agents = (config.agents && config.agents.length ? config.agents : DEFAULT_AGENTS);
  return { config, path, exists: true };
}
