import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recordEvent, readEvents, toActivityOutcome } from "../src/activity.js";
import {
  buildPrompt,
  parseBullets,
  summarizeWithGemini,
  NO_KEY_MESSAGE,
} from "../src/summarize.js";

test("activity: append/read round-trip in a temp dir", () => {
  const repo = mkdtempSync(join(tmpdir(), "relay-activity-"));
  const ev = recordEvent(repo, { agent: "fakeA", kind: "leg-start", outcome: null, detail: "leg started" });
  assert.ok(ev);
  assert.equal(ev.agent, "fakeA");
  assert.equal(ev.kind, "leg-start");
  assert.equal(ev.outcome, null);
  assert.ok(!Number.isNaN(Date.parse(ev.t)), `ISO time: ${ev.t}`);

  recordEvent(repo, { agent: "fakeA", kind: "leg-done", outcome: "ok", detail: "exit 0" });
  const events = readEvents(repo);
  assert.equal(events.length, 2);
  assert.equal(events[0].kind, "leg-done"); // newest first
  assert.equal(events[1].kind, "leg-start");
  assert.equal(events[0].outcome, "ok");

  // one JSON object per line
  const lines = readFileSync(join(repo, ".relay", "activity.jsonl"), "utf8").trim().split("\n");
  assert.equal(lines.length, 2);
  for (const l of lines) assert.doesNotThrow(() => JSON.parse(l));
});

test("activity: read caps at last 200 events, newest first", () => {
  const repo = mkdtempSync(join(tmpdir(), "relay-activity-"));
  for (let i = 0; i < 250; i++) {
    recordEvent(repo, { agent: "a", kind: "snapshot", outcome: null, detail: `ev ${i}` });
  }
  const events = readEvents(repo);
  assert.equal(events.length, 200);
  assert.equal(events[0].detail, "ev 249");
  assert.equal(events[199].detail, "ev 50");
});

test("activity: corrupt lines skipped, missing store reads empty", () => {
  const repo = mkdtempSync(join(tmpdir(), "relay-activity-"));
  assert.deepEqual(readEvents(repo), []);
  recordEvent(repo, { agent: "a", kind: "leg-start", outcome: null, detail: "good" });
  appendFileSync(join(repo, ".relay", "activity.jsonl"), "not json at all\n");
  const events = readEvents(repo);
  assert.equal(events.length, 1);
  assert.equal(events[0].detail, "good");
});

test("activity: never throws when unwritable (file blocks .relay dir)", () => {
  const repo = mkdtempSync(join(tmpdir(), "relay-activity-"));
  writeFileSync(join(repo, ".relay"), "blocking file");
  assert.equal(recordEvent(repo, { agent: "a", kind: "leg-start", detail: "x" }), null);
  assert.deepEqual(readEvents(repo), []);
});

test("activity: outcome mapping keeps the contract vocabulary", () => {
  assert.equal(toActivityOutcome("ok"), "ok");
  assert.equal(toActivityOutcome("done"), "done");
  assert.equal(toActivityOutcome("limit"), "limit");
  assert.equal(toActivityOutcome("stopped"), "stopped");
  assert.equal(toActivityOutcome(null), null);
  assert.equal(toActivityOutcome("missing-binary"), "error");
  assert.equal(toActivityOutcome("auth"), "error");
});

test("summarize: prompt names what + agent + time", () => {
  const p = buildPrompt([{ t: "2026-01-01T00:00:00.000Z", agent: "claude", kind: "leg-done", outcome: "ok", detail: "exit 0" }]);
  assert.match(p, /short bullets/);
  assert.match(p, /which agent/);
  assert.match(p, /claude/);
});

test("summarize: bullets parsed one per line", () => {
  assert.deepEqual(parseBullets("- a did x at 1\n* b did y at 2\n\n3. c did z at 3\n"), ["a did x at 1", "b did y at 2", "c did z at 3"]);
  assert.deepEqual(parseBullets(""), []);
});

test("summarize: no key throws NO_KEY without any network call", async () => {
  let calls = 0;
  await assert.rejects(
    summarizeWithGemini([], { apiKey: "", fetchImpl: async () => { calls++; throw new Error("must not be called"); } }),
    (e) => e.code === "NO_KEY" && e.message === NO_KEY_MESSAGE
  );
  assert.equal(calls, 0);
});

test("summarize: success shapes {bullets, model, eventsUsed}", async () => {
  let seenUrl = "", seenBody = null;
  const fetchImpl = async (url, opts) => {
    seenUrl = url;
    seenBody = JSON.parse(opts.body);
    return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: "- claude finished at 1\n- codex stalled at 2\n" }] } }] }) };
  };
  const events = [
    { t: "t0", agent: "claude", kind: "leg-done", outcome: "ok", detail: "d0" },
    { t: "t1", agent: "codex", kind: "leg-done", outcome: "limit", detail: "d1" },
    { t: "t2", agent: "muse", kind: "leg-done", outcome: "ok", detail: "d2" },
  ];
  const r = await summarizeWithGemini(events, { maxEvents: 2, fetchImpl, apiKey: "k", model: "gemini-2.0-flash" });
  assert.deepEqual(r.bullets, ["claude finished at 1", "codex stalled at 2"]);
  assert.equal(r.model, "gemini-2.0-flash");
  assert.equal(r.eventsUsed, 2);
  assert.match(seenUrl, /gemini-2\.0-flash:generateContent/);
  assert.ok(seenBody.contents[0].parts[0].text.includes("muse"), "prompt covers the last 2 events");
});

test("summarize: fetch failure becomes UPSTREAM (message only, no stack)", async () => {
  await assert.rejects(
    summarizeWithGemini([], { apiKey: "k", fetchImpl: async () => { throw new Error("boom"); } }),
    (e) => e.code === "UPSTREAM" && e.message === "gemini request failed: boom"
  );
  await assert.rejects(
    summarizeWithGemini([], { apiKey: "k", fetchImpl: async () => ({ ok: false, status: 400, text: async () => "API key not valid" }) }),
    (e) => e.code === "UPSTREAM" && /400/.test(e.message) && /API key not valid/.test(e.message)
  );
});
