// Agent availability check ("doctor"). Spawns `<command> --version` locally
// with a short timeout — no model turn, no tokens — so beginners can see
// which agents can actually run before starting a relay.
import { spawn } from "node:child_process";

const isWin = process.platform === "win32";

export function checkBinary(command, { timeoutMs = 8000 } = {}) {
  // Shell-free first (correct for .exe paths with spaces); on Windows-only
  // spawn failure (.cmd shims like npm), retry through a shell. The retry
  // passes one command string so Node prints no DEP0190 warning.
  return attemptCheck(command, false, timeoutMs).then((r) =>
    (r.spawnError && isWin ? attemptShellString(command, timeoutMs) : r));
}

function attemptShellString(command, timeoutMs) {
  return new Promise((resolve) => {
    let out = "";
    let done = false;
    const finish = (result) => { if (!done) { done = true; resolve(result); } };
    let child;
    try {
      child = spawn(`"${command}" --version`, { shell: true, timeout: timeoutMs });
    } catch (e) {
      return finish({ command, found: false, version: "", error: String(e.message || e), spawnError: true });
    }
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { out += d; });
    child.on("error", (e) => finish({ command, found: false, version: "", error: String(e.message || e), spawnError: true }));
    child.on("close", (code) => {
      const first = out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)[0] || "";
      finish({ command, found: code === 0, version: first.slice(0, 120), error: code === 0 ? "" : `exit ${code}` });
    });
    setTimeout(() => { try { child.kill(); } catch { /* gone */ } finish({ command, found: false, version: "", error: "timed out", spawnError: true }); }, timeoutMs + 2000);
  });
}

function attemptCheck(command, useShell, timeoutMs) {
  return new Promise((resolve) => {
    let out = "";
    let done = false;
    const finish = (result) => { if (!done) { done = true; resolve(result); } };
    let child;
    try {
      child = spawn(command, ["--version"], { shell: useShell, timeout: timeoutMs });
    } catch (e) {
      return finish({ command, found: false, version: "", error: String(e.message || e), spawnError: true });
    }
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { out += d; });
    child.on("error", (e) => finish({ command, found: false, version: "", error: String(e.message || e), spawnError: true }));
    child.on("close", (code) => {
      const first = out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)[0] || "";
      finish({ command, found: code === 0, version: first.slice(0, 120), error: code === 0 ? "" : `exit ${code}` });
    });
    setTimeout(() => { try { child.kill(); } catch { /* gone */ } finish({ command, found: false, version: "", error: "timed out", spawnError: true }); }, timeoutMs + 2000);
  });
}

export async function doctorAgents(agents) {
  const out = [];
  for (const a of agents) {
    if (a.enabled === false) { out.push({ name: a.name, kind: a.kind, command: a.command, enabled: false, found: false, version: "", error: "" }); continue; }
    const r = await checkBinary(a.command);
    out.push({ name: a.name, kind: a.kind, command: a.command, enabled: true, ...r });
  }
  return out;
}
