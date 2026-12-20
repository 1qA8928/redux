import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { checkBinary, doctorAgents } from "../src/doctor.js";
import { runRelay } from "../src/runner.js";

test("doctor: real binary found, bogus binary missing", async () => {
  const ok = await checkBinary(process.execPath);
  assert.equal(ok.found, true);
  assert.match(ok.version, /v?\d+\.\d+/);

  const missing = await checkBinary("definitely-not-a-real-binary-xyz");
  assert.equal(missing.found, false);
});

test("doctor: disabled agents skipped without spawning", async () => {
  const out = await doctorAgents([
    { name: "node", kind: "command", command: process.execPath, enabled: true },
    { name: "off", kind: "command", command: "definitely-not-a-real-binary-xyz", enabled: false },
  ]);
  assert.equal(out[0].found, true);
  assert.equal(out[1].enabled, false);
  assert.equal(out[1].found, false);
});

test("relay: missing agent binary is skipped, never hangs or spends", async () => {
  const repo = mkdtempSync(join(tmpdir(), "doctor-relay-"));
  execFileSync("git", ["init", "-q"], { cwd: repo });
  execFileSync("git", ["config", "user.email", "t@t.t"], { cwd: repo });
  execFileSync("git", ["config", "user.name", "t"], { cwd: repo });
  writeFileSync(join(repo, "HANDOFF.md"), "# Handoff\n\nSTATUS: in-progress\n");
  execFileSync("git", ["add", "-A"], { cwd: repo });
  execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: repo });
  const config = {
    goal: "g", branch: "relay/main", verify_command: "",
    max_rounds: 1, poll_interval_secs: 0, snapshot_on_exit: false,
    agents: [{ name: "muse", kind: "muse", command: "definitely-not-a-real-binary-xyz", enabled: true }],
  };
  const result = await runRelay(repo, config, {});
  assert.equal(result.done, false);
  assert.deepEqual(result.summary.map((s) => s.outcome), ["missing-binary"]);
});
