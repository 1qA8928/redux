import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyFailure, parseWaitSeconds, parseMuseUsage } from "../src/limits.js";
import { structuredIsError } from "../src/agents.js";

test("exit 0 is never a limit, even if output mentions limits", () => {
  assert.equal(classifyFailure({ exitCode: 0, output: "edited rate-limiter docs, 429 turns handled" }), "ok");
});

test("claude weekly limit on failed run", () => {
  assert.equal(classifyFailure({ exitCode: 1, output: "You've hit your weekly limit · resets Aug 13 at 8am" }), "limit");
});

test("codex usage_limit_reached", () => {
  assert.equal(classifyFailure({ exitCode: 1, output: '{"type":"error","error":{"type":"usage_limit_reached"}}' }), "limit");
});

test("auth failure is not a limit", () => {
  assert.equal(classifyFailure({ exitCode: 1, output: "Failed to authenticate: OAuth session expired" }), "auth");
});

test("generic failure", () => {
  assert.equal(classifyFailure({ exitCode: 1, output: "panic in parser" }), "error");
});

test("wait_seconds and resets-in parsing", () => {
  assert.equal(parseWaitSeconds("wait_seconds=125"), 125);
  assert.equal(parseWaitSeconds("Retry-After: 42"), 42);
  assert.equal(parseWaitSeconds("resets in 2h"), 7200);
  assert.equal(parseWaitSeconds("resets in 15m"), 900);
});

test("muse usage exhausted with reset", () => {
  const future = Date.now() + 30 * 60 * 1000;
  const j = JSON.stringify({ allowance: { window: { usedPercent: 100, resetsAtMs: future }, weekly: { usedPercent: 40 } } });
  const r = parseMuseUsage(j);
  assert.equal(r.exhausted, true);
  assert.ok(r.resetInSecs > 1700 && r.resetInSecs <= 1800);
});

test("muse usage not exhausted", () => {
  const r = parseMuseUsage(JSON.stringify({ allowance: { window: { usedPercent: 10 } } }));
  assert.equal(r.exhausted, false);
});

test("claude json is_error extraction", () => {
  assert.equal(structuredIsError('{"is_error":true,"result":"limit"}'), true);
  assert.equal(structuredIsError('{"is_error":false}'), false);
  assert.equal(structuredIsError("plain text"), null);
});
