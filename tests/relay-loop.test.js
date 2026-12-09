import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { runRelay } from "../src/runner.js";

const here = dirname(fileURLToPath(import.meta.url));
const fake = join(here, "fixtures", "fake-agent.js");

function sh(repo, args) {
  return execFileSync("git", args, { cwd: repo, encoding: "utf8" });
}

test("relay: limit leg hands off to done leg, snapshot excludes secrets", async () => {
  const repo = mkdtempSync(join(tmpdir(), "relay-test-"));
  sh(repo, ["init", "-q"]);
  sh(repo, ["config", "user.email", "t@t.t"]);
  sh(repo, ["config", "user.name", "t"]);
  writeFileSync(join(repo, "HANDOFF.md"), "# Handoff\n\nSTATUS: in-progress\n\n## Next step\n- start\n");
  writeFileSync(join(repo, "verify.js"), "process.exit(0);\n");
  writeFileSync(join(repo, "app.txt"), "start\n");
  sh(repo, ["add", "-A"]);
  sh(repo, ["commit", "-q", "-m", "init"]);

  const config = {
    goal: "test goal",
    branch: "relay/main",
    verify_command: `"${process.execPath}" verify.js`,
    max_rounds: 1,
    poll_interval_secs: 0,
    snapshot_on_exit: true,
    agents: [
      { name: "fakeA", kind: "command", command: process.execPath, args: [fake, "--mode=limit", "--name=fakeA"], prompt_via: "file", enabled: true },
      { name: "fakeB", kind: "command", command: process.execPath, args: [fake, "--mode=done", "--name=fakeB"], prompt_via: "file", enabled: true },
    ],
  };

  const result = await runRelay(repo, config, {});
  assert.equal(result.done, true);
  assert.deepEqual(result.summary.map((s) => s.outcome), ["limit", "ok"]);

  const app = readFileSync(join(repo, "app.txt"), "utf8");
  assert.match(app, /leg by fakeA \(limit\)/);
  assert.match(app, /leg by fakeB \(done\)/);
  assert.match(readFileSync(join(repo, "HANDOFF.md"), "utf8"), /STATUS: done/);

  const tree = sh(repo, ["ls-tree", "-r", "--name-only", "relay/main"]);
  assert.ok(!tree.split(/\r?\n/).includes(".env"), ".env must not be committed");
  const log = sh(repo, ["log", "--oneline", "relay/main"]);
  assert.match(log, /relay snapshot: fakeA/);
});
