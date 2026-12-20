import { existsSync, writeFileSync, appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { defaultConfig, toToml } from "./config.js";
import { HANDOFF_TEMPLATE } from "./brief.js";

// Shared by CLI (`relay init`) and the web UI "Initialize" button.
// verifyCommand comes from zero-token auto-detection (detect.js) — no typing.
export function initRepo(repo, { goal = "", verifyCommand = "" } = {}) {
  const actions = [];
  const cfgPath = join(repo, "relay.toml");
  if (!existsSync(cfgPath)) {
    const cfg = defaultConfig(goal);
    if (verifyCommand) cfg.verify_command = verifyCommand;
    writeFileSync(cfgPath, toToml(cfg));
    actions.push("wrote relay.toml");
  }

  const handoff = join(repo, "HANDOFF.md");
  if (!existsSync(handoff)) { writeFileSync(handoff, HANDOFF_TEMPLATE.replace("{goal}", goal || "(set the goal)")); actions.push("wrote HANDOFF.md"); }

  const agentsMd = join(repo, "AGENTS.md");
  const pointer = "\n\n## Relay handoff\nBefore starting work, read `HANDOFF.md` in the repo root and follow it. Update it as you work (goal, done, decisions incl. rejected, files touched, verify commands + results, smallest next step). Set `STATUS: done` only when the goal is complete and verified.\n";
  if (!existsSync(agentsMd)) { writeFileSync(agentsMd, `# Project instructions${pointer}`); actions.push("wrote AGENTS.md"); }
  else if (!readFileSync(agentsMd, "utf8").includes("HANDOFF.md")) { appendFileSync(agentsMd, pointer); actions.push("appended handoff pointer to AGENTS.md"); }

  const claudeMd = join(repo, "CLAUDE.md");
  if (!existsSync(claudeMd)) { writeFileSync(claudeMd, "@AGENTS.md\n"); actions.push("wrote CLAUDE.md (@AGENTS.md import)"); }

  const gitignore = join(repo, ".gitignore");
  const gi = existsSync(gitignore) ? readFileSync(gitignore, "utf8") : "";
  if (!/(^|\n)\.relay\//.test(gi)) { appendFileSync(gitignore, "\n# relay briefs (agent prompts)\n.relay/\n"); actions.push("updated .gitignore"); }

  return actions;
}
