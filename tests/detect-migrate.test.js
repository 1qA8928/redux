import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { detectProject, applyDetection } from "../src/detect.js";
import { exportBundle, writeBundle, readBundle, importBundle } from "../src/migrate.js";

const fresh = (prefix) => mkdtempSync(join(tmpdir(), prefix));

test("detect: node project goal + verify from package.json, no typing", () => {
  const dir = fresh("detect-node-");
  writeFileSync(join(dir, "package.json"), JSON.stringify({
    name: "todo-cli", description: "Tiny todo CLI", scripts: { test: "node --test" },
  }));
  const d = detectProject(dir);
  assert.equal(d.language, "node");
  assert.equal(d.goal, "Tiny todo CLI");
  assert.equal(d.verify_command, "npm test");
});

test("detect: rust/go/python/dotnet/make fallbacks", () => {
  let dir = fresh("detect-rust-");
  writeFileSync(join(dir, "Cargo.toml"), '[package]\nname = "x"\n');
  assert.equal(detectProject(dir).verify_command, "cargo test");

  dir = fresh("detect-go-");
  writeFileSync(join(dir, "go.mod"), "module x\n");
  assert.equal(detectProject(dir).verify_command, "go test ./...");

  dir = fresh("detect-py-");
  writeFileSync(join(dir, "requirements.txt"), "pytest\n");
  assert.equal(detectProject(dir).verify_command, "pytest");

  dir = fresh("detect-make-");
  writeFileSync(join(dir, "Makefile"), "test:\n\tnpm test\n");
  assert.equal(detectProject(dir).verify_command, "make test");

  dir = fresh("detect-empty-");
  const d = detectProject(dir);
  assert.equal(d.goal, "");
  assert.equal(d.verify_command, "");
  assert.ok(d.details.some((s) => s.startsWith("goal: not found")));
});

test("detect: README heading becomes goal", () => {
  const dir = fresh("detect-readme-");
  writeFileSync(join(dir, "README.md"), "# Build a landing page\n\nBlah.\n");
  assert.equal(detectProject(dir).goal, "Build a landing page");
});

test("applyDetection writes relay.toml + HANDOFF goal without overwriting set values", () => {
  const dir = fresh("detect-apply-");
  execFileSync("git", ["init", "-q"], { cwd: dir });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ description: "Auto goal", scripts: { test: "node --test" } }));
  const actions = applyDetection(dir, detectProject(dir));
  assert.ok(actions.length > 0);
  assert.match(readFileSync(join(dir, "relay.toml"), "utf8"), /goal = "Auto goal"/);
  assert.match(readFileSync(join(dir, "relay.toml"), "utf8"), /verify_command = "npm test"/);

  // second run with different detection must not clobber user values
  const again = applyDetection(dir, { goal: "Other", verify_command: "other-cmd", details: [] });
  assert.equal(again.length, 0);
  assert.match(readFileSync(join(dir, "relay.toml"), "utf8"), /goal = "Auto goal"/);
});

test("migrate: export/import bundle round-trips relay state", async () => {
  const src = fresh("migrate-src-");
  execFileSync("git", ["init", "-q"], { cwd: src });
  execFileSync("git", ["config", "user.email", "t@t.t"], { cwd: src });
  execFileSync("git", ["config", "user.name", "t"], { cwd: src });
  writeFileSync(join(src, "relay.toml"), 'goal = "Move me"\n');
  writeFileSync(join(src, "HANDOFF.md"), "# Handoff\n\nSTATUS: in-progress\n");
  writeFileSync(join(src, "app.txt"), "x\n");
  execFileSync("git", ["add", "-A"], { cwd: src });
  execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: src });

  const bundlePath = join(src, "state.redux-bundle.json");
  const { goal } = await writeBundle(src, bundlePath);
  assert.equal(goal, "Move me");
  const bundle = readBundle(bundlePath);
  assert.equal(bundle.kind, "redux-bundle");
  assert.match(bundle.handoff, /STATUS: in-progress/);
  assert.match(bundle.gitLog, /init/);

  const dst = fresh("migrate-dst-");
  execFileSync("git", ["init", "-q"], { cwd: dst });
  const actions = importBundle(dst, bundle);
  assert.ok(actions.some((a) => a === "wrote relay.toml"));
  assert.ok(actions.some((a) => a === "wrote HANDOFF.md"));
  assert.match(readFileSync(join(dst, "HANDOFF.md"), "utf8"), /STATUS: in-progress/);

  // re-import keeps existing user files
  const again = importBundle(dst, bundle);
  assert.ok(again.some((a) => a === "kept existing HANDOFF.md"));
});

test("migrate: bad bundle files rejected", () => {
  const dir = fresh("migrate-bad-");
  const p = join(dir, "bad.json");
  writeFileSync(p, JSON.stringify({ kind: "nope", version: 1 }));
  assert.throws(() => readBundle(p), /Not a redux bundle/);
  writeFileSync(p, JSON.stringify({ kind: "redux-bundle", version: 999 }));
  assert.throws(() => readBundle(p), /Unsupported bundle version/);
});
