import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ensureBranch, snapshot, headSha } from "./git.js";
import { buildBrief, readHandoff, isDone, nextStepLine } from "./brief.js";
import { buildCommand, structuredIsError } from "./agents.js";
import { classifyFailure, parseWaitSeconds, parseMuseUsage } from "./limits.js";
import { recordEvent, toActivityOutcome } from "./activity.js";

// Stop support for the web UI: stopCurrentRun() kills the active agent
// child (SIGTERM) and prevents further legs in this run.
let activeChild = null;
let stopRequested = false;
export function stopCurrentRun() {
  stopRequested = true;
  if (activeChild) { try { activeChild.kill("SIGTERM"); } catch { /* already gone */ } }
  return { stopped: true };
}
export function resetStop() { stopRequested = false; }
export function isStopRequested() { return stopRequested; }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isWin = process.platform === "win32";

// Run a child, tee output to our stdout/stderr, keep a capped tail buffer
// for limit/auth classification. Shell-free spawn first (correct for real
// .exe paths with spaces); on Windows-only spawn failure (npm .cmd shims),
// retry through a shell.
function runOnce(command, args, { cwd, input = null, useShell = false }) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, shell: useShell });
    activeChild = child;
    let tail = "";
    const keep = (d) => { tail = (tail + d).slice(-512 * 1024); };
    child.stdout.on("data", (d) => { process.stdout.write(d); keep(String(d)); });
    child.stderr.on("data", (d) => { process.stderr.write(d); keep(String(d)); });
    child.on("error", (e) => resolve({ code: -1, output: tail + String(e), spawnError: e }));
    child.on("close", (code) => { if (activeChild === child) activeChild = null; resolve({ code: code ?? -1, output: tail }); });
    if (input != null) { child.stdin.write(input); child.stdin.end(); }
  });
}

export async function runTee(command, args, opts = {}) {
  const first = await runOnce(command, args, opts);
  if (!first.spawnError || !isWin) return first;
  const second = await runOnce(command, args, { ...opts, useShell: true });
  // A missing binary surfaces as ENOENT shell-free but as cmd.exe's
  // "not recognized" exit-1 through a shell — map that back to missing
  // so the relay reports missing-binary instead of a cryptic error.
  if (second.spawnError) return first;
  if (second.code !== 0 && /not recognized|not found|commandnotfound/i.test(second.output)) return first;
  return second;
}

// Split a plain command line into argv tokens (double quotes group spaces).
// verify_command is a plain command by design: no pipes/redirects, which
// keeps Windows paths with spaces working without cmd.exe quoting games.
export function splitCommand(commandLine) {
  const tokens = [];
  let cur = "", inQuote = false;
  for (const ch of commandLine.trim()) {
    if (ch === '"') { inQuote = !inQuote; continue; }
    if (!inQuote && /\s/.test(ch)) { if (cur) { tokens.push(cur); cur = ""; } continue; }
    cur += ch;
  }
  if (cur) tokens.push(cur);
  return tokens;
}

function runCapture(cmd, args, cwd, useShell) {
  const child = spawn(cmd, args, { cwd, shell: useShell });
  let out = "";
  child.stdout.on("data", (d) => { out += d; process.stdout.write(d); });
  child.stderr.on("data", (d) => { out += d; process.stderr.write(d); });
  return new Promise((resolve) => {
    child.on("error", (e) => resolve({ code: -1, output: out, spawnError: e }));
    child.on("close", (code) => resolve({ code: code ?? -1, output: out }));
  });
}

export async function runShell(commandLine, cwd) {
  const [cmd, ...args] = splitCommand(commandLine);
  if (!cmd) return { code: -1, output: "" };
  const first = await runCapture(cmd, args, cwd, false);
  // Windows .cmd shims (npm etc.) cannot spawn shell-free; retry via shell.
  if (first.spawnError && isWin) return runCapture(cmd, args, cwd, true);
  return first;
}

async function musePreflight(agent, repo) {
  // `muse usage --json` needs no model turn and reports reset times.
  const child = spawn(agent.command, ["usage", "--json"], { cwd: repo, shell: isWin });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (out += d));
  return new Promise((resolve) => {
    child.on("error", () => resolve({ exhausted: false, resetInSecs: null, missing: true }));
    child.on("close", () => resolve({ ...parseMuseUsage(out), missing: false }));
  });
}

function banner(lines) {
  const w = Math.max(...lines.map((l) => l.length)) + 2;
  console.log("+" + "-".repeat(w));
  for (const l of lines) console.log(`| ${l.padEnd(w - 2)} |`);
  console.log("+" + "-".repeat(w));
}

export async function runRelay(repo, config, opts = {}) {
  const branchInfo = await ensureBranch(repo, config.branch);
  console.log(`[relay] branch ${branchInfo.branch}${branchInfo.created ? " (created)" : ""} @ ${await headSha(repo)}`);
  const agents = config.agents.filter((a) => a.enabled !== false);
  if (!agents.length) throw new Error("No enabled agents in relay.toml");
  const maxRounds = opts.maxRounds ?? config.max_rounds ?? 3;
  const onlyAgent = opts.onlyAgent || null;
  mkdirSync(join(repo, ".relay"), { recursive: true });
  recordEvent(repo, { agent: "relay", kind: "run-start", outcome: null, detail: `relay started (${agents.length} agents, maxRounds ${maxRounds})` });

  const finishRun = (outcome, detail) =>
    recordEvent(repo, { agent: "relay", kind: "run-done", outcome, detail });

  const summary = [];
  for (let round = 1; round <= maxRounds; round++) {
    console.log(`\n[relay] -- round ${round}/${maxRounds} --`);
    const exhausted = new Set(summary.filter((s) => s.round === round - 1 || s.round === round).filter((s) => s.outcome === "limit").map((s) => s.agent));
    let waitCandidates = [];

    for (const agent of agents) {
      if (stopRequested) { console.log("[relay] stopped by user"); for (const a of agents) summary.push({ round, agent: a.name, outcome: "stopped" }); printSummary(summary); finishRun("stopped", "relay stopped by user"); return { done: false, stopped: true, summary }; }
      if (onlyAgent && agent.name !== onlyAgent) continue;
      if (agent.kind === "muse") {
        const pre = await musePreflight(agent, repo);
        if (pre.missing) {
          console.log(`[relay] ${agent.name}: "muse usage" unavailable (binary missing?) - trying launch anyway`);
        } else if (pre.exhausted) {
          console.log(`[relay] ${agent.name}: usage exhausted (pre-flight), skipping this round`);
          summary.push({ round, agent: agent.name, outcome: "limit", detail: `reset in ${pre.resetInSecs ?? "?"}s` });
          if (pre.resetInSecs != null) waitCandidates.push(pre.resetInSecs);
          continue;
        }
      }

      const brief = await buildBrief(repo, { goal: config.goal, agentName: agent.name });
      const promptFile = join(repo, ".relay", `brief-${agent.name}.md`);
      writeFileSync(promptFile, brief);
      let spec;
      try { spec = buildCommand(agent, { prompt: brief, promptFile }); }
      catch (e) { summary.push({ round, agent: agent.name, outcome: "error", detail: e.message }); continue; }

      banner([`leg: ${agent.name} (${agent.kind})`, `cmd: ${spec.command} ${spec.args.map((a) => (a.length > 40 ? a.slice(0, 40) + "..." : a)).join(" ")}`]);
      recordEvent(repo, { agent: agent.name, kind: "leg-start", outcome: null, detail: `leg started (round ${round})` });
      const startedHead = await headSha(repo);
      const run = await runTee(spec.command, spec.args, { cwd: repo, input: spec.stdin });
      const isErr = structuredIsError(run.output);
      const outcome = stopRequested ? "stopped" : run.spawnError
        ? (String(run.spawnError.message).includes("ENOENT") ? "missing-binary" : "error")
        : classifyFailure({ exitCode: run.code, output: run.output, isError: isErr === true });
      recordEvent(repo, { agent: agent.name, kind: "leg-done", outcome: toActivityOutcome(outcome), detail: `outcome=${outcome} exit=${run.code}` });
      const wait = parseWaitSeconds(run.output);
      if (wait != null) waitCandidates.push(wait);

      let snap = { committed: false, secrets: [] };
      if (config.snapshot_on_exit !== false) {
        const note = outcome === "limit" ? "unfinished, agent cut off here" : `agent exited ${run.code}`;
        const next = nextStepLine(readHandoff(repo));
        try {
          snap = await snapshot(repo, `relay snapshot: ${agent.name} (${note})${next ? `; next: ${next}` : ""}`);
        } catch (e) { console.log(`[relay] snapshot failed: ${e.message}`); }
      }
      if (snap.secrets?.length) console.log(`[relay] WARNING secret files excluded from snapshot: ${snap.secrets.join(", ")}`);

      let verifyPass = null;
      const doneClaimed = isDone(readHandoff(repo));
      if (config.verify_command && (doneClaimed || outcome === "ok")) {
        console.log(`[relay] verify: ${config.verify_command}`);
        verifyPass = (await runShell(config.verify_command, repo)).code === 0;
      }
      summary.push({ round, agent: agent.name, outcome, detail: `exit ${run.code}${snap.committed ? ", snapshot committed" : ""}${wait != null ? `, wait ${wait}s` : ""}` });
      console.log(`[relay] ${agent.name}: outcome=${outcome} exit=${run.code} head ${startedHead} -> ${await headSha(repo)}`);

      if (outcome === "stopped") { printSummary(summary); finishRun("stopped", `leg ${agent.name} stopped`); return { done: false, stopped: true, summary }; }
      if (doneClaimed && outcome === "ok" && verifyPass !== false) {
        printSummary(summary);
        console.log("[relay] DONE - HANDOFF.md says STATUS: done" + (verifyPass === true ? " and verify passed" : ""));
        finishRun("done", `relay done via ${agent.name}`);
        return { done: true, summary };
      }
      if (onlyAgent) { printSummary(summary); finishRun(toActivityOutcome(outcome), `single-leg run (${agent.name}: ${outcome})`); return { done: false, summary }; }
    }

    if (round < maxRounds) {
      const wait = onlyAgent ? 0 : (waitCandidates.length ? Math.min(...waitCandidates) : (config.poll_interval_secs || 300));
      const capped = Math.min(wait, 3600);
      console.log(`[relay] all agents exhausted/failed this round; waiting ${capped}s before round ${round + 1}`);
      if (capped > 0) await sleep(capped * 1000);
    }
  }
  printSummary(summary);
  console.log("[relay] NOT DONE - every agent exhausted or max rounds reached. Re-run `relay run` after a reset.");
  finishRun("limit", "relay ended: agents exhausted or max rounds reached");
  return { done: false, summary };
}

function printSummary(summary) {
  console.log("\n[relay] +----------+--------+----------+------------------------------");
  console.log("[relay] | round    | agent  | outcome  | detail");
  for (const s of summary) console.log(`[relay] | ${String(s.round).padEnd(8)} | ${s.agent.padEnd(6)} | ${s.outcome.padEnd(8)} | ${s.detail}`);
  console.log("[relay] +----------+--------+----------+------------------------------");
}
