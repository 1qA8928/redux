// Portable relay-state migration between projects. A bundle is plain JSON:
// relay.toml + HANDOFF.md + agent pointer files + recent git log. Git history
// itself moves via git (push/pull) — the bundle carries the relay state.
// Everything is local file I/O: zero tokens, works offline.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "./config.js";
import { readHandoff } from "./brief.js";
import { recentLog, isRepo } from "./git.js";

export const BUNDLE_VERSION = 1;
export const BUNDLE_KIND = "redux-bundle";

const readText = (p) => (existsSync(p) ? readFileSync(p, "utf8") : "");

export async function exportBundle(repoDir) {
  const { config } = loadConfig(repoDir);
  return {
    kind: BUNDLE_KIND,
    version: BUNDLE_VERSION,
    exportedAt: new Date().toISOString(),
    goal: config.goal,
    relayToml: readText(join(repoDir, "relay.toml")),
    handoff: readHandoff(repoDir),
    agentsMd: readText(join(repoDir, "AGENTS.md")),
    claudeMd: readText(join(repoDir, "CLAUDE.md")),
    gitLog: (await isRepo(repoDir)) ? await recentLog(repoDir, 30) : "(not a git repo)",
  };
}

export async function writeBundle(repoDir, outPath) {
  const bundle = await exportBundle(repoDir);
  writeFileSync(outPath, JSON.stringify(bundle, null, 2));
  return { outPath, goal: bundle.goal };
}

export function readBundle(bundlePath) {
  let data;
  try {
    data = JSON.parse(readFileSync(bundlePath, "utf8"));
  } catch {
    throw new Error(`Not a readable bundle file: ${bundlePath}`);
  }
  if (!data || data.kind !== BUNDLE_KIND) throw new Error(`Not a redux bundle: ${bundlePath}`);
  if (data.version !== BUNDLE_VERSION) throw new Error(`Unsupported bundle version ${data.version} (want ${BUNDLE_VERSION})`);
  return data;
}

// Copy bundle state into a project. Never deletes user files: relay-owned
// files are written when missing, overwritten only when the bundle carries
// content and the target file is missing or still a template.
export function importBundle(repoDir, bundle) {
  const actions = [];
  const put = (name, content) => {
    if (!content) return;
    const p = join(repoDir, name);
    if (!existsSync(p)) {
      writeFileSync(p, content);
      actions.push(`wrote ${name}`);
    } else {
      actions.push(`kept existing ${name}`);
    }
  };
  put("relay.toml", bundle.relayToml);
  put("HANDOFF.md", bundle.handoff);
  put("AGENTS.md", bundle.agentsMd);
  put("CLAUDE.md", bundle.claudeMd);
  return actions;
}
