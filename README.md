# redux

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

## Desktop app

Double-click `Redux.vbs` for a windowless launch (no console, no URL
typing — it feels like a real app), or `Redux.bat` if you want to see the
server log, or run `npm run desktop`. It starts the same
local dashboard and opens it in its own Edge/Chrome app window — no terminal
typing, no browser tabs. Closing the window stops the server. Flags match the
server (`--repo`, `--port`, `--host`), plus `--browser=edge|chrome|auto` and
`--no-browser` for server-only mode.

Open http://127.0.0.1:4173 and:

1. **Initialize** — creates the demo workspace (`git init` + relay files) if this folder is not a relay project yet.
2. **Order agents** — enable/reorder the enabled CLIs you have signed in. Last enabled is the last resort before relay waits for a reset.
3. **Set goal + verify command** — plain command only (e.g. `npm test`), no pipes. Done = `HANDOFF.md` says `STATUS: done` **and** verify passes.
4. **Run one leg** — smoke-test a single agent. Watch the live console. Stop anytime.
5. **Run relay** — full sequential baton-pass. Rate-limited agents are skipped; when all are exhausted, relay waits for the earliest known reset.

The layout is ASCII-flavoured but restrained: corner ticks, `[ redux ]`
logo, dotted dividers — the rest is a modern control surface.

API (local only): `/api/healthz`, `/api/status`, `/api/brief`,
`/api/events` (SSE console), `/api/run`, `/api/stop`, `/api/init-repo`,
`/api/agent-toggle`, `/api/agent-move`, `/api/handoff` (GET + POST),
`/api/goal`, `/api/detect`, `/api/doctor`, `/api/export`, `/api/import`
(POST), `/api/activity`, `/api/summarize` (POST), `/api/settings`
(GET + POST), `/api/logos` (GET + POST).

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
redux init --goal "Build X"
# edit relay.toml: goal, verify_command, agent order
redux run                    # full relay
redux run --agent muse       # one smoke-test turn only
redux doctor                 # which agent apps are installed (zero tokens)
redux status
redux brief                  # preview what the next agent receives
redux export --out state.json   # carry relay state to another project
redux import state.json         # ...and load it there
```

No human typing is needed to onboard a project: `redux init` (or the
dashboard's Initialize button) detects the goal (package.json description,
README heading) and the verify command (`npm test`, `cargo test`,
`pytest`, `go test ./...`, `dotnet test`, `make test`, …) from the repo
itself. `redux detect` shows what was found; `redux detect --apply`
writes it into an existing project.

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

`redux init` creates:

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

## Tokens: what is free, what is not

Free (zero model tokens, works offline): the dashboard, `detect`,
`doctor`, `export`/`import`, brief previews, init, and every button
except Run. These are local file reads and `--version` probes.

Not free: pressing **Run**. That launches your real agent app, and the
turn costs whatever that agent's own plan/quota charges. No free API or
local model removes that cost — the coding work *is* model inference.
What you *can* do: point a `command`-kind agent at a local model for
zero-cost turns, e.g. an Ollama entry in `relay.toml`:

```toml
[[agents]]
name = "local"
kind = "command"
command = "ollama"
args = ["run", "qwen2.5-coder", "{prompt}"]
enabled = false
```

It runs entirely on your machine, but be honest about the trade: it has
no tool loop, so it emits text rather than doing agentic file work.
Keep it disabled unless you want cheap draft turns.

## Settings page

The dashboard has two views. **Dashboard** runs and monitors; **Settings**
holds everything configurable: the Gemini key, summary model, goal, verify
command, max rounds, poll interval, agent order, and per-agent logos.
`GET /api/settings` reports the current state (key masked, never full
unless `?reveal=1`); `POST /api/settings` saves a partial patch with
validation. Secrets live in `<repo>/.relay/settings.json` — git-ignored,
never exported, never committed. `GEMINI_API_KEY` / `GEMINI_MODEL` env vars
still work as a fallback when nothing is stored.

## Activity + summaries

Every relay run appends events (`run-start`, `leg-start`, `leg-done`,
`run-done`) to `<repo>/.relay/activity.jsonl` (one JSON object per line).
`GET /api/activity` returns the last 200, newest first, plus each agent's
uploaded logo. The Activity panel lists them with logos and auto-refreshes;
upload a logo per agent in Settings (PNG/JPG/GIF/SVG, max 256KB, stored in
`<repo>/.relay/logos.json`, also local-only).

`POST /api/summarize {maxEvents?}` turns recent activity into short bullets
via the free Google Gemini API. Setup:

1. Get a free key at Google AI Studio (`https://aistudio.google.com/apikey`).
2. Paste it on the Settings page (Reveal views it back), or
   `set GEMINI_API_KEY=...` (Windows) / `export GEMINI_API_KEY=...`.
3. Optional: model + events-per-summary on the Settings page
   (`GEMINI_MODEL`, default `gemini-2.0-flash`).

Without a key the endpoint returns HTTP 503 and the dashboard shows a hint —
no network call is made. With a key, only pressing **Summarize** calls the
API.

What costs money: nothing in redux itself. Run legs cost whatever your agent
CLIs charge, and Summarize counts against *your own* Gemini free-quota use.
Everything else (dashboard, activity log, detect, doctor, brief previews) is
free and offline.

## Tests

```bash
npm test
```

Unit tests cover TOML parsing, limit classification, Muse usage parsing,
adapter command building, and an end-to-end relay in a temp git repo with
a fake agent (work leg, then limit leg, then done leg).
