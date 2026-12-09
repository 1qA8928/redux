# relay

A small orchestrator that runs coding agents **one at a time**, in a priority
order, handing work over through git + `HANDOFF.md`. When an agent hits its
usage limit (or finishes a leg), the next agent reads the handoff brief and
continues — so a hackathon does not stop dead when one plan's quota ends.

```
Agent A works -> commits -> hits limit -> orchestrator snapshots ->
brief (HANDOFF.md + git log + diff --stat) -> Agent B continues -> ...
```

## Web UI

A zero-dependency local dashboard — same runner, friendlier face. The UI
uses **zero model tokens**. Tokens are spent only when a Run leg launches
a real agent CLI.

```bash
npm start                          # UI against the current directory
node src/server.js --repo=~/my-project   # UI against a specific project
# RELAY_PORT=4173 RELAY_HOST=127.0.0.1 npm start
```

Open http://127.0.0.1:4173 and:

1. **Initialize** — creates the demo workspace (`git init` + relay files) if this folder is not a relay project yet.
2. **Order agents** — enable/reorder the enabled CLIs you have signed in. Last enabled is the last resort before relay waits for a reset.
3. **Set goal + verify command** — plain command only (e.g. `npm test`), no pipes. Done = `HANDOFF.md` says `STATUS: done` **and** verify passes.
4. **Run one leg** — smoke-test a single agent. Watch the live console. Stop anytime.
5. **Run relay** — full sequential baton-pass. Rate-limited agents are skipped; when all are exhausted, relay waits for the earliest known reset.

The layout is ASCII-flavoured but restrained: corner ticks, `[ relay ]`
logo, dotted dividers — the rest is a modern control surface.

API (local only): `/api/healthz`, `/api/status`, `/api/brief`,
`/api/events` (SSE console), `/api/run`, `/api/stop`, `/api/init-repo`,
`/api/agent-toggle`, `/api/agent-move`, `/api/handoff`, `/api/goal`.

Stress probe (never triggers a run, so zero tokens):
`npm run stress` against a running server.

## Why sequential

Two agents editing the same checkout at the same time overwrite each other
and collide at merge time. A relay is safe. A parallel team needs separate
branches/worktrees per agent — out of scope here by design.

## Quick start

Requires Node >= 18, git, and at least one agent CLI signed in.

```bash
cd <your-project>          # a git repo
relay init --goal "Build X"
# edit relay.toml: goal, verify_command, agent order
relay run                    # full relay
relay run --agent muse       # one smoke-test leg only
relay status
relay brief                  # preview what the next agent receives
```

Run from this folder without installing: `node src/cli.js <command>`.

## Agents

| kind      | launch (verified against vendor docs)                     | notes |
|-----------|-----------------------------------------------------------|-------|
| `claude`  | `claude -p "<brief>" --output-format json`                | `is_error` in JSON result gates limit detection |
| `codex`   | `codex exec --json -s workspace-write "<brief>"`          | sandbox flag is required; exec defaults restricted |
| `muse`    | `muse exec --json --disable-approval --prompt-file <f>`   | pre-flight via `muse usage --json`; prompt via file avoids quoting |
| `command` | your `command` + `args` (`{prompt}` / `{promptFile}`)    | for Antigravity `agy`, OpenCode, future CLIs |

Notes:

- **Gemini CLI is not a default agent.** Since 2026-06-18 it no longer
  serves free / Google AI Pro / Ultra personal accounts; those users moved
  to Antigravity CLI (`agy`). The sample config keeps that slot disabled.
- Headless agents cannot ask permission mid-run. Muse runs with
  `--disable-approval` (sandbox kept on). Claude/Codex permissions are
  governed by your own CLI settings — configure them before a relay run.
- Muse quota is separate from Claude/Codex quotas. Order in `relay.toml`
  is the priority order; last is the last resort before waiting for a reset.

## How a leg ends

1. Agent exits (done, limit, auth error, or crash).
2. Orchestrator snapshots: `git add -A` + commit on `relay/main`
   (secret files like `.env` are unstaged, never committed).
3. Outcome is classified from exit code **and** structured output/error
   text. Exit 0 alone never proves success.
4. If `HANDOFF.md` says `STATUS: done`, the orchestrator runs
   `verify_command`; done + verify pass ends the relay.
5. On a usage limit, that agent is marked exhausted for the round. When
   every agent is exhausted, relay waits for the earliest known reset
   (or `poll_interval_secs`) and starts a new round, up to `max_rounds`.

## Handoff protocol

`relay init` creates:

- `HANDOFF.md` — goal, status, done, decisions incl. rejected, files
  touched, verify commands + results, smallest next step.
- `AGENTS.md` — shared instructions with a pointer to `HANDOFF.md`.
  Codex and Muse read this directly (Muse checks `AGENTS.md` first).
- `CLAUDE.md` — one-line `@AGENTS.md` import. Claude Code reads
  `CLAUDE.md` first and only falls back to `AGENTS.md` when no
  `CLAUDE.md` exists, so the import makes it share the same file.

Every agent prompt also says: read `HANDOFF.md`, verify state by running
the verify commands, commit small with reasons, update `HANDOFF.md`
during work and before exiting.

## Config (`relay.toml`)

```toml
goal = "Build the thing"
branch = "relay/main"
verify_command = "npm test"   # plain command only, no pipes/redirects; quote paths with spaces
max_rounds = 3
poll_interval_secs = 300
snapshot_on_exit = true

[[agents]]
name = "claude"
kind = "claude"
command = "claude"
enabled = true

[[agents]]
name = "muse"
kind = "muse"
command = "muse"
enabled = true
```

## Language note

The original plan was Rust. Rust gives a single fast binary, but startup
time is irrelevant here — legs are dominated by model/API latency. This
implementation is zero-dependency Node so it runs anywhere Node runs,
with the same module shape (config / git / brief / limits / agents /
runner). Porting the loop to Rust later does not change the protocol.

## Tests

```bash
npm test
```

Unit tests cover TOML parsing, limit classification, Muse usage parsing,
adapter command building, and an end-to-end relay in a temp git repo with
a fake agent (work leg, then limit leg, then done leg).
