#!/usr/bin/env node
// relay - sequential coding-agent relay.
//   relay init [--goal "..."]   set up relay.toml + HANDOFF.md in this repo
//   relay run [--agent NAME] [--max-rounds N] [--config relay.toml]
//   relay status                branch, recent commits, handoff state
//   relay brief                 print the brief the next agent would get
import { existsSync, writeFileSync, appendFileSync, readFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { loadConfig, defaultConfig, toToml } from "./config.js";
import { isRepo, ensureBranch, recentLog, diffStat, currentBranch, headSha } from "./git.js";
import { HANDOFF_TEMPLATE, readHandoff, handoffStatus, nextStepLine, buildBrief } from "./brief.js";
import { runRelay } from "./runner.js";
import { initRepo } from "./init.js";

const HELP = `relay - coding-agent relay (git + HANDOFF.md handoff)

Usage:
  relay init [--goal "..."]     create relay.toml, HANDOFF.md, AGENTS.md pointer
  relay run [options]           run agents in priority order until done/exhausted
      --agent NAME              run only this one leg (smoke test)
      --max-rounds N            override max_rounds from relay.toml
      --config PATH             default relay.toml
  relay status                  show branch, log, handoff status, agents
  relay brief                   print the brief the next agent would receive
`;

function flag(args, name) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
}

async function requireRepo(repo) {
  if (!(await isRepo(repo))) throw new Error(`Not a git repository: ${repo}\nRun \`relay init\` inside a git repo, or \`git init\` first.`);
}

async function cmdInit(repo, args) {
  await requireRepo(repo);
  const goal = flag(args, "--goal") || "";
  const actions = initRepo(repo, { goal });
  for (const a of actions) console.log(`[relay] ${a}`);
  if (!actions.length) console.log("[relay] already initialized, left unchanged");
  console.log("[relay] init done. Next: edit relay.toml goal/agent order, then `relay run`.");
}
async function cmdStatus(repo, args) {
  await requireRepo(repo);
  const { config, exists } = loadConfig(repo, flag(args, "--config"));
  const handoff = readHandoff(repo);
  console.log("[relay] +----------------------+----------------------------------------");
  console.log(`[relay] | config               | relay.toml ${exists ? "" : "(missing - defaults in use; run relay init)"}`);
  console.log(`[relay] | branch               | ${await currentBranch(repo)}  @ ${await headSha(repo)}`);
  console.log(`[relay] | handoff STATUS       | ${handoffStatus(handoff)}`);
  console.log(`[relay] | next step            | ${nextStepLine(handoff) || "(none recorded)"}`);
  console.log("[relay] | agents (priority)    |");
  for (const a of config.agents) console.log(`[relay] |   ${a.enabled === false ? "[off]" : "     "} ${a.name} (${a.kind}: ${a.command})`);
  console.log("[relay] +----------------------+----------------------------------------");
  console.log(await recentLog(repo, 5));
}

async function cmdBrief(repo, args) {
  await requireRepo(repo);
  const { config } = loadConfig(repo, flag(args, "--config"));
  console.log(await buildBrief(repo, { goal: config.goal, agentName: "(next)" }));
}

async function cmdRun(repo, args) {
  await requireRepo(repo);
  const { config } = loadConfig(repo, flag(args, "--config"));
  const { stat } = await diffStat(repo);
  if (stat !== "(no changes)") console.log(`[relay] note: worktree already dirty:\n${stat}`);
  const mr = flag(args, "--max-rounds");
  const result = await runRelay(repo, config, {
    onlyAgent: flag(args, "--agent"),
    maxRounds: mr ? parseInt(mr, 10) : undefined,
  });
  process.exitCode = result.done ? 0 : 2;
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const repo = resolve(flag(args, "--repo") || process.cwd());
  try {
    switch (cmd) {
      case "init": return await cmdInit(repo, args);
      case "status": return await cmdStatus(repo, args);
      case "brief": return await cmdBrief(repo, args);
      case "run": return await cmdRun(repo, args);
      case "--help": case "-h": case "help": case undefined: console.log(HELP); return;
      default: console.error(`Unknown command "${cmd}".\n${HELP}`); process.exitCode = 2;
    }
  } catch (e) {
    console.error(`[relay] ERROR: ${e.message}`);
    process.exitCode = 1;
  }
}

main();
