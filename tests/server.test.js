import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 4319;
const BASE = `http://127.0.0.1:${PORT}`;

async function waitHealth(timeoutMs = 10000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try { const r = await fetch(`${BASE}/api/healthz`); if (r.ok) return; } catch { /* not up */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("server did not start");
}

test("web UI server: status, init via API, agent toggle, static page", async () => {
  const repo = mkdtempSync(join(tmpdir(), "relay-ui-"));
  execFileSync("git", ["init", "-q"], { cwd: repo });
  execFileSync("git", ["config", "user.email", "t@t.t"], { cwd: repo });
  execFileSync("git", ["config", "user.name", "t"], { cwd: repo });
  writeFileSync(join(repo, "app.txt"), "x\n");
  execFileSync("git", ["add", "-A"], { cwd: repo });
  execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: repo });

  const server = spawn(process.execPath, [join(root, "src", "server.js"), `--port=${PORT}`, `--repo=${repo}`], { stdio: "ignore" });
  try {
    await waitHealth();

    const page = await (await fetch(`${BASE}/`)).text();
    assert.match(page, /\[ redux/);
    assert.match(page, /tokens spent by this dashboard/);

    let status = await (await fetch(`${BASE}/api/status`)).json();
    assert.equal(status.initialized, false);
    assert.equal(status.isRepo, true);
    assert.equal(status.agents.length, 4);
    assert.equal(status.agents[2].name, "muse");

    const initRes = await (await fetch(`${BASE}/api/init-repo`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ goal: "UI test goal" }),
    })).json();
    assert.ok(initRes.actions.length >= 2);

    status = await (await fetch(`${BASE}/api/status`)).json();
    assert.equal(status.initialized, true);
    assert.equal(status.goal, "UI test goal");

    const toggle = await (await fetch(`${BASE}/api/agent-toggle`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "codex", enabled: false }),
    })).json();
    assert.equal(toggle.agents.find((a) => a.name === "codex").enabled, false);

    const brief = await (await fetch(`${BASE}/api/brief`)).json();
    assert.match(brief.brief, /UI test goal/);
    assert.ok(brief.estTokens > 0 && brief.estTokens < 5000, `brief est tokens sane: ${brief.estTokens}`);
  } finally {
    server.kill();
  }
});
