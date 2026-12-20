#!/usr/bin/env node
// redux desktop launcher: starts the local dashboard server, then opens it
// in a dedicated app window (Edge/Chrome --app mode). Zero dependencies.
//
//   node src/desktop.js                    # serves demo-project, opens app window
//   node src/desktop.js --repo=../my-app   # serve a specific project
//   node src/desktop.js --no-browser       # server only, open the URL yourself
//
// The dashboard itself makes zero model calls. Tokens are spent only when a
// Run leg launches a real agent CLI.
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(join(dirname(fileURLToPath(import.meta.url)), ".."));

const WIN_BROWSERS = [
  { name: "edge", paths: ["C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe", "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"] },
  { name: "chrome", paths: ["C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe"] },
];

export function parseDesktopArgs(argv) {
  const flag = (name) => {
    const hit = argv.find((a) => a.startsWith(`--${name}=`));
    return hit ? hit.slice(name.length + 3) : null;
  };
  const has = (name) => argv.includes(`--${name}`);
  return {
    port: parseInt(flag("port") || process.env.RELAY_PORT || "4173", 10),
    host: flag("host") || process.env.RELAY_HOST || "127.0.0.1",
    repo: resolve(flag("repo") || process.env.RELAY_REPO || join(root, "demo-project")),
    browser: flag("browser") || process.env.REDUX_BROWSER || "auto",
    noBrowser: has("no-browser"),
    help: has("help") || argv.includes("-h"),
  };
}

const KNOWN_BROWSERS = ["auto", "edge", "chrome", "default"];

export function browserError(browser) {
  if (KNOWN_BROWSERS.includes(browser)) return null;
  return `unknown --browser="${browser}" (want ${KNOWN_BROWSERS.join("|")})`;
}

export function findBrowser(preference = "auto") {
  const order = preference === "auto"
    ? WIN_BROWSERS
    : [...WIN_BROWSERS.filter((b) => b.name === preference), ...WIN_BROWSERS.filter((b) => b.name !== preference)];
  for (const b of order) {
    for (const p of b.paths) {
      if (existsSync(p)) return { name: b.name, path: p };
    }
  }
  // Fall back to PATH lookup (non-Windows or custom installs).
  const nixBin = { edge: "microsoft-edge", chrome: "google-chrome" };
  const winBin = { edge: "msedge", chrome: "chrome" };
  for (const b of order) {
    try {
      const probe = process.platform === "win32" ? "where" : "which";
      const r = spawnSync(probe, [process.platform === "win32" ? winBin[b.name] : nixBin[b.name]], { encoding: "utf8" });
      if (r.status === 0 && r.stdout.trim()) return { name: b.name, path: r.stdout.trim().split(/\r?\n/)[0] };
    } catch { /* not on PATH */ }
  }
  return null;
}

export async function waitForHealth(base, timeoutMs = 15000) {
  const t0 = Date.now();
  for (;;) {
    try {
      const r = await fetch(`${base}/api/healthz`);
      if (r.ok) return;
    } catch { /* not up yet */ }
    if (Date.now() - t0 > timeoutMs) throw new Error(`dashboard did not answer at ${base}/api/healthz`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

const HELP = `redux desktop — agent-relay dashboard in its own window

usage: node src/desktop.js [--repo=PATH] [--port=N] [--host=ADDR]
                           [--browser=edge|chrome|auto] [--no-browser]

  --repo=PATH     project to serve (default: ./demo-project)
  --port=N        dashboard port (default 4173, or RELAY_PORT)
  --host=ADDR     bind address (default 127.0.0.1, or RELAY_HOST)
  --browser=NAME  edge, chrome, auto (default), or default (= no window)
  --no-browser    start the server only, skip the app window
  --help          this text

Double-click Redux.bat for the same thing with no terminal typing.
`;

async function main() {
  const opts = parseDesktopArgs(process.argv.slice(2));
  if (opts.help || Number.isNaN(opts.port)) {
    process.stdout.write(HELP);
    process.exit(opts.help ? 0 : 1);
  }
  const badBrowser = browserError(opts.browser);
  if (badBrowser) {
    process.stderr.write(`[redux] ${badBrowser}\n\n${HELP}`);
    process.exit(1);
  }
  const url = `http://${opts.host}:${opts.port}`;
  const server = spawn(process.execPath, [join(root, "src", "server.js"), `--port=${opts.port}`, `--host=${opts.host}`, `--repo=${opts.repo}`], {
    stdio: "inherit",
  });
  const stop = () => { try { server.kill(); } catch { /* already gone */ } };
  process.on("SIGINT", () => { stop(); process.exit(0); });
  process.on("SIGTERM", stop);
  server.on("exit", (code) => process.exit(code ?? 0));

  try {
    await waitForHealth(url);
  } catch (e) {
    process.stderr.write(`[redux] ${e.message}\n`);
    stop();
    process.exit(1);
  }

  if (opts.noBrowser) {
    process.stdout.write(`[redux] desktop server at ${url}  (repo: ${opts.repo})\n`);
    return; // runs until Ctrl+C
  }

  const found = opts.browser === "default" ? null : findBrowser(opts.browser);
  if (!found) {
    process.stdout.write(`[redux] no Edge/Chrome found — open ${url} in your browser  (repo: ${opts.repo})\n`);
    return;
  }
  process.stdout.write(`[redux] opening ${found.name} app window at ${url}\n`);
  const win = spawn(found.path, [`--app=${url}`], { stdio: "ignore", detached: false });
  win.on("exit", () => stop());
  win.on("error", (e) => {
    process.stderr.write(`[redux] could not open ${found.name}: ${e.message}\n`);
    process.stdout.write(`[redux] open ${url} in your browser instead  (server keeps running, Ctrl+C to stop)\n`);
  });
}

const invokedAsMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedAsMain) await main();
