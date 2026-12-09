import { test } from "node:test";
import assert from "node:assert/strict";
import { parseToml, toToml, defaultConfig } from "../src/config.js";
import { buildCommand } from "../src/agents.js";
import { handoffStatus, isDone, nextStepLine } from "../src/brief.js";
import { isSecretPath } from "../src/git.js";
import { splitCommand } from "../src/runner.js";

test("toml round trip", () => {
  const cfg = defaultConfig("My goal");
  const parsed = parseToml(toToml(cfg));
  assert.equal(parsed.goal, "My goal");
  assert.equal(parsed.branch, "relay/main");
  assert.equal(parsed.max_rounds, 3);
  assert.equal(parsed.agents.length, 4);
  assert.equal(parsed.agents[2].name, "muse");
  assert.equal(parsed.agents[3].enabled, false);
});

test("toml strings with # inside survive", () => {
  const p = parseToml('goal = "fix #123 thing" # trailing comment\n');
  assert.equal(p.goal, "fix #123 thing");
});

test("claude adapter shape", () => {
  const c = buildCommand({ kind: "claude", command: "claude" }, { prompt: "PROMPT", promptFile: "/tmp/b.md" });
  assert.deepEqual(c.args.slice(0, 2), ["-p", "PROMPT"]);
  assert.ok(c.args.includes("--output-format"));
});

test("codex adapter shape", () => {
  const c = buildCommand({ kind: "codex", command: "codex" }, { prompt: "PROMPT", promptFile: "/tmp/b.md" });
  assert.equal(c.args[0], "exec");
  assert.ok(c.args.includes("workspace-write"));
  assert.ok(c.args.includes("PROMPT"));
});

test("muse adapter uses prompt file, approval disabled, sandbox kept", () => {
  const c = buildCommand({ kind: "muse", command: "muse" }, { prompt: "PROMPT", promptFile: "/tmp/b.md" });
  assert.deepEqual(c.args.slice(0, 2), ["exec", "--json"]);
  assert.ok(c.args.includes("--disable-approval"));
  assert.ok(c.args.includes("--prompt-file"));
  assert.ok(!c.args.includes("--yolo"));
});

test("generic adapter placeholder substitution", () => {
  const c = buildCommand({ kind: "command", command: "agy", args: ["--prompt-file", "{promptFile}"], prompt_via: "file" }, { prompt: "P", promptFile: "/tmp/b.md" });
  assert.deepEqual(c.args, ["--prompt-file", "/tmp/b.md"]);
});

test("handoff status parsing", () => {
  assert.equal(handoffStatus("STATUS: done\n"), "done");
  assert.equal(isDone("STATUS: in-progress\n"), false);
  assert.equal(nextStepLine("## Next step\n- add refresh tokens\n"), "add refresh tokens");
});

test("splitCommand tokenizes plain verify commands", () => {
  assert.deepEqual(splitCommand("npm test"), ["npm", "test"]);
  assert.deepEqual(splitCommand(`"C:\\Program Files\\nodejs\\node.exe" verify.js`), ["C:\\Program Files\\nodejs\\node.exe", "verify.js"]);
});

test("secret path detection", () => {
  assert.equal(isSecretPath(".env"), true);
  assert.equal(isSecretPath("config/.env.local"), true);
  assert.equal(isSecretPath(".env.example"), false);
  assert.equal(isSecretPath("src/app.js"), false);
  assert.equal(isSecretPath("certs/server.pem"), true);
});
