#!/usr/bin/env node
// Fake relay agent for tests. Behavior via RELAY_FAKE_MODE:
//   work  - append a line to app.txt, update HANDOFF next step, exit 0
//   limit - append a line, update HANDOFF, print a usage-limit error, exit 1
//   done  - append a line, set STATUS: done, exit 0
import { appendFileSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const modeArg = process.argv.find((a) => a.startsWith("--mode="));
const nameArg = process.argv.find((a) => a.startsWith("--name="));
const mode = (modeArg ? modeArg.slice("--mode=".length) : process.env.RELAY_FAKE_MODE) || "work";
const repo = process.cwd();
appendFileSync(join(repo, "app.txt"), `leg by ${nameArg ? nameArg.slice("--name=".length) : "fake"} (${mode})\n`);
writeFileSync(join(repo, ".env"), "SECRET_SHOULD_NOT_BE_COMMITTED=1\n");

let handoff = existsSync(join(repo, "HANDOFF.md"))
  ? readFileSync(join(repo, "HANDOFF.md"), "utf8")
  : "# Handoff\n\nSTATUS: in-progress\n\n## Next step\n- start\n";
handoff = handoff.replace("## Next step\n- start", `## Next step\n- after ${mode} leg`);
if (mode === "done") handoff = handoff.replace(/STATUS:\s*\S+/, "STATUS: done");
writeFileSync(join(repo, "HANDOFF.md"), handoff);

if (mode === "limit") {
  console.error("You've hit your usage limit. wait_seconds=1");
  process.exit(1);
}
console.log(`fake agent ${mode} ok`);
