#!/usr/bin/env node
// relay web UI server. Zero dependencies (node:http only).
// IMPORTANT token note: this dashboard makes ZERO model calls. Tokens are
// spent only when you press Run and an agent leg launches an actual CLI.
import { createServer } from "node:http";
import { readFileSync, existsSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve, extname, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, toToml } from "./config.js";
import { isRepo, currentBranch, headSha, recentLog, git } from "./git.js";
import { readHandoff, handoffStatus, nextStepLine, buildBrief, writeHandoff } from "./brief.js";
import { initRepo } from "./init.js";
import { runRelay, stopCurrentRun, resetStop } from "./runner.js";
import { detectProject } from "./detect.js";
import { exportBundle, importBundle, BUNDLE_KIND, BUNDLE_VERSION } from "./migrate.js";
import { doctorAgents } from "./doctor.js";
import { readEvents } from "./activity.js";
import { summarizeWithGemini } from "./summarize.js";
import { saveSettings, effectiveGemini, maskKey, loadLogos, saveLogo } from "./settings.js";

const root = resolve(join(dirname(fileURLToPath(import.meta.url)), ".."));
const publicDir = join(root, "public");

const cliFlag = (name) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};
const PORT = parseInt(cliFlag("port") || process.env.RELAY_PORT || "4173", 10);
const HOST = cliFlag("host") || process.env.RELAY_HOST || "127.0.0.1";
const REPO = resolve(cliFlag("repo") || process.env.RELAY_REPO || process.cwd());

let running = false;
let lastRun = null;
const sseClients = new Set();
let logBuffer = [];

function broadcast(line) {
  logBuffer.push(line);
  if (logBuffer.length > 500) logBuffer = logBuffer.slice(-500);
  const payload = `data: ${JSON.stringify({ line })}\n\n`;
  for (const res of sseClients) { try { res.write(payload); } catch { /* gone */ } }
}

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(body);
}

async function statusPayload() {
  const repoOk = await isRepo(REPO);
  const initialized = existsSync(join(REPO, "HANDOFF.md")) && existsSync(join(REPO, "relay.toml"));
  const { config, exists } = loadConfig(REPO);
  const handoff = repoOk || initialized ? readHandoff(REPO) : "";
  let branch = null, head = null, log = [];
  if (repoOk) {
    [branch, head, log] = await Promise.all([
      currentBranch(REPO),
      headSha(REPO),
      recentLog(REPO, 12).then((s) => s.split(/\r?\n/).filter(Boolean)),
    ]);
  }
  return {
    repo: REPO,
    isRepo: repoOk,
    initialized,
    configExists: exists,
    branch, head, log,
    goal: config.goal,
    verifyCommand: config.verify_command || "",
    maxRounds: config.max_rounds,
    agents: config.agents.map((a) => ({ name: a.name, kind: a.kind, command: a.command, enabled: a.enabled !== false })),
    handoff: { status: handoff ? handoffStatus(handoff) : "none", next: handoff ? nextStepLine(handoff) : "", raw: handoff },
    running,
    lastRun,
    tokenNote: "Dashboard makes 0 model calls. Tokens only spent when a Run leg launches an agent CLI.",
  };
}

async function handleRun(body) {
  if (running) return { error: "A run is already in progress" };
  const { config } = loadConfig(REPO);
  running = true;
  resetStop();
  logBuffer = [];
  // Tee runner console output to SSE clients while the run is active.
  const origOut = process.stdout.write.bind(process.stdout);
  const origErr = process.stderr.write.bind(process.stderr);
  process.stdout.write = (chunk, ...rest) => { broadcast(String(chunk)); return origOut(chunk, ...rest); };
  process.stderr.write = (chunk, ...rest) => { broadcast(String(chunk)); return origErr(chunk, ...rest); };
  try {
    const result = await runRelay(REPO, config, {
      onlyAgent: body.agent || null,
      maxRounds: body.maxRounds ? parseInt(body.maxRounds, 10) : undefined,
    });
    lastRun = { done: result.done, stopped: !!result.stopped, summary: result.summary, at: new Date().toISOString() };
    broadcast(`[redux] run finished: done=${result.done} stopped=${!!result.stopped}\n`);
    return { started: true, done: result.done };
  } catch (e) {
    lastRun = { done: false, error: e.message, at: new Date().toISOString() };
    broadcast(`[redux] run error: ${e.message}\n`);
    return { started: true, error: e.message };
  } finally {
    process.stdout.write = origOut;
    process.stderr.write = origErr;
    running = false;
  }
}

function saveConfig(mutator) {
  const { config } = loadConfig(REPO);
  mutator(config);
  writeFileSync(join(REPO, "relay.toml"), toToml(config));
  return config;
}

const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".md": "text/plain; charset=utf-8" };

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const path = url.pathname;
  try {
    if (req.method === "GET" && path === "/api/healthz") return json(res, 200, { ok: true, running });
    if (req.method === "GET" && path === "/api/status") return json(res, 200, await statusPayload());
    if (req.method === "GET" && path === "/api/handoff") {
      const { config } = loadConfig(REPO);
      return json(res, 200, { raw: readHandoff(REPO), goal: config.goal });
    }
    if (req.method === "GET" && path === "/api/brief") {
      const { config } = loadConfig(REPO);
      const brief = await buildBrief(REPO, { goal: config.goal, agentName: "(next)" });
      return json(res, 200, { brief, chars: brief.length, estTokens: Math.round(brief.length / 4) });
    }
    if (req.method === "GET" && path === "/api/detect") {
      return json(res, 200, detectProject(REPO));
    }
    if (req.method === "GET" && path === "/api/doctor") {
      const { config } = loadConfig(REPO);
      return json(res, 200, { agents: await doctorAgents(config.agents) });
    }
    if (req.method === "GET" && path === "/api/export") {
      return json(res, 200, await exportBundle(REPO));
    }
    if (req.method === "GET" && path === "/api/activity") {
      const events = readEvents(REPO, { limit: 200 });
      return json(res, 200, { events, count: events.length, logos: loadLogos(REPO) });
    }
    if (req.method === "GET" && path === "/api/logos") {
      return json(res, 200, { logos: loadLogos(REPO) });
    }
    if (req.method === "GET" && path === "/api/settings") {
      const { config } = loadConfig(REPO);
      const g = effectiveGemini(REPO);
      const out = {
        gemini: { configured: !!g.key, source: g.source, hint: g.key ? maskKey(g.key) : "", model: g.model },
        summarize: { maxEvents: g.maxEvents },
        relay: {
          goal: config.goal,
          verifyCommand: config.verify_command || "",
          maxRounds: config.max_rounds,
          pollIntervalSecs: config.poll_interval_secs,
        },
        server: { port: PORT, host: HOST, repo: REPO },
      };
      if (url.searchParams.get("reveal") === "1") out.gemini.key = g.key;
      return json(res, 200, out);
    }
    if (req.method === "GET" && path === "/api/events") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
      for (const line of logBuffer) res.write(`data: ${JSON.stringify({ line })}\n\n`);
      sseClients.add(res);
      req.on("close", () => sseClients.delete(res));
      return;
    }
    if (req.method === "POST") {
      let body = "";
      for await (const chunk of req) body += chunk;
      let data = {};
      try { data = body ? JSON.parse(body) : {}; } catch { return json(res, 400, { error: "bad JSON" }); }

      if (path === "/api/init-repo") {
        if (!(await isRepo(REPO))) await git(REPO, ["init", "-q"]);
        // Zero typing needed: goal + verify auto-detected from the repo.
        const det = detectProject(REPO);
        const actions = initRepo(REPO, {
          goal: data.goal || det.goal || "Demo goal: describe what the agents should build",
          verifyCommand: det.verify_command,
        });
        return json(res, 200, { actions, detected: det, status: await statusPayload() });
      }
      if (path === "/api/import") {
        const bundle = data.bundle;
        if (!bundle || bundle.kind !== BUNDLE_KIND) return json(res, 400, { error: "not a redux bundle (missing kind)" });
        if (bundle.version !== BUNDLE_VERSION) return json(res, 400, { error: `unsupported bundle version ${bundle.version}` });
        const actions = importBundle(REPO, bundle);
        return json(res, 200, { actions, status: await statusPayload() });
      }
      if (path === "/api/run") {
        if (running) return json(res, 409, { error: "run already in progress" });
        handleRun(data); // background by design; follow via /api/events + /api/status
        return json(res, 202, { started: true });
      }
      if (path === "/api/stop") return json(res, 200, stopCurrentRun());
      if (path === "/api/summarize") {
        const g = effectiveGemini(REPO);
        const maxEvents = Number.isFinite(+data.maxEvents) && +data.maxEvents > 0
          ? Math.floor(+data.maxEvents)
          : g.maxEvents;
        if (!g.key) return json(res, 503, { error: "summaries need a free GEMINI_API_KEY (Settings page or env)" });
        try {
          // readEvents is newest-first; summarize chronologically.
          const chronological = readEvents(REPO, { limit: 200 }).slice().reverse();
          return json(res, 200, await summarizeWithGemini(chronological, { maxEvents, apiKey: g.key, model: g.model }));
        } catch (e) {
          const msg = String((e && e.message) || e).slice(0, 500);
          if (e && e.code === "UPSTREAM") return json(res, 502, { error: msg });
          return json(res, 500, { error: msg });
        }
      }
      if (path === "/api/settings") {
        const allowed = ["geminiKey", "geminiModel", "summarizeMaxEvents", "maxRounds", "pollIntervalSecs", "goal", "verifyCommand"];
        const patch = {};
        for (const k of allowed) if (data[k] !== undefined) patch[k] = data[k];
        if (Object.keys(patch).length === 0) return json(res, 400, { error: "nothing to save" });
        try {
          saveSettings(REPO, patch);
        } catch (e) { return json(res, 400, { error: e.message }); }
        if (patch.maxRounds !== undefined || patch.pollIntervalSecs !== undefined || patch.goal !== undefined || patch.verifyCommand !== undefined) {
          try {
            saveConfig((c) => {
              if (patch.maxRounds !== undefined) {
                const n = Number(patch.maxRounds);
                if (!Number.isInteger(n) || n < 1 || n > 10) throw new Error("maxRounds must be an integer 1–10");
                c.max_rounds = n;
              }
              if (patch.pollIntervalSecs !== undefined) {
                const n = Number(patch.pollIntervalSecs);
                if (!Number.isInteger(n) || n < 30) throw new Error("pollIntervalSecs must be an integer >= 30");
                c.poll_interval_secs = n;
              }
              if (patch.goal !== undefined) c.goal = String(patch.goal || "");
              if (patch.verifyCommand !== undefined) c.verify_command = String(patch.verifyCommand);
            });
          } catch (e) { return json(res, 400, { error: e.message }); }
        }
        return json(res, 200, { saved: true });
      }
      if (path === "/api/logos") {
        try {
          const logos = saveLogo(REPO, data.name, data.dataUrl);
          return json(res, 200, { saved: true, logos });
        } catch (e) { return json(res, 400, { error: e.message }); }
      }
      if (path === "/api/agent-toggle") {
        const cfg = saveConfig((c) => { const a = c.agents.find((x) => x.name === data.name); if (a) a.enabled = !!data.enabled; });
        return json(res, 200, { agents: cfg.agents });
      }
      if (path === "/api/agent-move") {
        const cfg = saveConfig((c) => {
          const i = c.agents.findIndex((x) => x.name === data.name);
          const j = data.dir === "up" ? i - 1 : i + 1;
          if (i >= 0 && j >= 0 && j < c.agents.length) [c.agents[i], c.agents[j]] = [c.agents[j], c.agents[i]];
        });
        return json(res, 200, { agents: cfg.agents });
      }
      if (path === "/api/handoff") {
        writeHandoff(REPO, String(data.raw || ""));
        return json(res, 200, { saved: true });
      }
      if (path === "/api/goal") {
        saveConfig((c) => { c.goal = String(data.goal || ""); if (data.verifyCommand !== undefined) c.verify_command = String(data.verifyCommand); });
        return json(res, 200, { saved: true });
      }
      return json(res, 404, { error: "not found" });
    }
    // static files (index by default)
    const rel = path === "/" ? "index.html" : path.slice(1);
    const file = join(publicDir, rel);
    if (!file.startsWith(publicDir) || !existsSync(file)) { res.writeHead(404); return res.end("not found"); }
    res.writeHead(200, { "Content-Type": MIME[extname(file)] || "application/octet-stream" });
    return res.end(readFileSync(file));
  } catch (e) {
    return json(res, 500, { error: e.message });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[redux] UI at http://${HOST}:${PORT}  (repo: ${REPO})`);
  console.log("[redux] dashboard uses 0 model tokens; only Run legs spend tokens");
});

export { server, statusPayload };
