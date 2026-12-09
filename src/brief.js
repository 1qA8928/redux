import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { recentLog, diffStat } from "./git.js";

export const HANDOFF_TEMPLATE = `# Handoff

Goal: {goal}

STATUS: in-progress

## Done so far
- (nothing yet)

## Decisions (including rejected approaches)
- (none yet)

## Files touched
- (none yet)

## Verify with
- (exact commands, e.g. npm test)

## Next step
- (smallest concrete next action)

## Open questions / traps
- (none yet)
`;

export function handoffPath(repo) { return join(repo, "HANDOFF.md"); }

export function readHandoff(repo) {
  const p = handoffPath(repo);
  return existsSync(p) ? readFileSync(p, "utf8") : HANDOFF_TEMPLATE.replace("{goal}", "(set the goal)");
}

export function handoffStatus(text) {
  const m = text.match(/^STATUS:\s*(\S+)/im);
  return m ? m[1].toLowerCase() : "unknown";
}

export function isDone(text) { return handoffStatus(text) === "done"; }

export function nextStepLine(text) {
  const m = text.match(/## Next step\s*\n-?\s*(.+)/i);
  return m ? m[1].trim() : "";
}

export function writeHandoff(repo, text) { writeFileSync(handoffPath(repo), text); }

// Brief = goal + handoff + recent commits + diff stat. Capped on purpose:
// a curated handoff is ~500-1000 tokens; raw history would blow the budget.
export async function buildBrief(repo, { goal, agentName }) {
  const handoff = readHandoff(repo);
  const log = await recentLog(repo, 20);
  const { stat, status } = await diffStat(repo);
  return [
    `You are agent "${agentName}" in a relay. A previous agent may have been cut off mid-work.`,
    `Read HANDOFF.md below first. Verify the current state yourself (run the verify commands) before continuing.`,
    `As you work: commit small, with WHY in the message and "next: ..." at the end.`,
    `Update HANDOFF.md during your work and before you exit: goal, done, decisions incl. rejected, files touched, verify commands+results, smallest next step.`,
    `When the goal is fully done and verified, set the line "STATUS: done" in HANDOFF.md.`,
    ``,
    `## Goal`,
    goal || "(see HANDOFF.md)",
    ``,
    `## HANDOFF.md`,
    handoff,
    ``,
    `## Recent commits`,
    log,
    ``,
    `## WORKTREE DIFF STAT`,
    stat,
    ``,
    `## git status`,
    status,
  ].join("\n");
}
