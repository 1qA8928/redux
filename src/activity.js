// Activity event store: append-only JSONL at <repo>/.relay/activity.jsonl.
// Zero dependencies. Never throws for IO problems: logs to stderr and
// continues (returns null / []), so a broken log never breaks a relay run.
import { appendFileSync, mkdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

export const ACTIVITY_KINDS = ["run-start", "leg-start", "leg-done", "run-done", "snapshot"];
export const ACTIVITY_OUTCOMES = ["ok", "done", "limit", "error", "stopped", null];

export function activityPath(repo) {
  return join(repo, ".relay", "activity.jsonl");
}

// Map a runner outcome string onto the stored outcome vocabulary.
// Unknown runner outcomes (e.g. "missing-binary", "auth") fold to "error";
// the original string stays in `detail`.
export function toActivityOutcome(outcome) {
  if (outcome === null || outcome === undefined) return null;
  return ["ok", "done", "limit", "error", "stopped"].includes(outcome) ? outcome : "error";
}

export function recordEvent(repo, { agent, kind, outcome = null, detail = "" }) {
  try {
    const event = {
      t: new Date().toISOString(),
      agent: String(agent || ""),
      kind,
      outcome: outcome ?? null,
      detail: String(detail || ""),
    };
    mkdirSync(join(repo, ".relay"), { recursive: true });
    appendFileSync(activityPath(repo), JSON.stringify(event) + "\n", "utf8");
    return event;
  } catch (e) {
    console.error(`[relay] activity append failed: ${e.message}`);
    return null;
  }
}

// Newest-first array, capped at the last `limit` events (default 200).
// Corrupt lines are skipped; an unreadable store reads as empty.
export function readEvents(repo, { limit = 200 } = {}) {
  try {
    const p = activityPath(repo);
    if (!existsSync(p)) return [];
    const events = [];
    for (const line of readFileSync(p, "utf8").split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        events.push(JSON.parse(line));
      } catch {
        /* skip one corrupt line */
      }
    }
    const n = Math.max(0, limit);
    return events.slice(-n).reverse();
  } catch (e) {
    console.error(`[relay] activity read failed: ${e.message}`);
    return [];
  }
}
