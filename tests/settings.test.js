import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  defaultSettings, loadSettings, saveSettings,
  effectiveGemini, maskKey, loadLogos, saveLogo,
} from "../src/settings.js";

const fresh = () => mkdtempSync(join(tmpdir(), "redux-settings-"));
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

test("settings default to empty key, default max events", () => {
  const d = defaultSettings();
  assert.equal(d.geminiKey, "");
  assert.equal(d.summarizeMaxEvents, 50);
});

test("settings save/load round-trip in an empty dir", () => {
  const dir = fresh();
  assert.deepEqual(loadSettings(dir), defaultSettings());
  saveSettings(dir, { geminiKey: "AIza-test", geminiModel: "gemini-2.0-flash", summarizeMaxEvents: 12 });
  assert.equal(loadSettings(dir).geminiKey, "AIza-test");
  assert.equal(loadSettings(dir).summarizeMaxEvents, 12);
});

test("settings reject bad values", () => {
  const dir = fresh();
  assert.throws(() => saveSettings(dir, { summarizeMaxEvents: 0 }), /1–200/);
  assert.throws(() => saveSettings(dir, { summarizeMaxEvents: 201 }), /1–200/);
  assert.throws(() => saveSettings(dir, { geminiKey: "x".repeat(501) }), /too long/);
  assert.throws(() => saveSettings(dir, { geminiModel: "x".repeat(101) }), /too long/);
  saveSettings(dir, { maxRounds: 99 }); // unknown keys ignored, no throw
  assert.equal(loadSettings(dir).summarizeMaxEvents, 50);
});

test("key masking never leaks the middle", () => {
  assert.equal(maskKey(""), "••••");
  assert.equal(maskKey("short"), "••••");
  const masked = maskKey("AIzaSyD1234567890abcdef");
  assert.ok(masked.startsWith("AIza") && masked.endsWith("cdef") && !masked.includes("1234567890"));
});

test("effective key: stored file wins, then env, then none", () => {
  const dir = fresh();
  const old = process.env.GEMINI_API_KEY;
  const oldModel = process.env.GEMINI_MODEL;
  try {
    delete process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_MODEL;
    assert.equal(effectiveGemini(dir).key, "");
    assert.equal(effectiveGemini(dir).source, "none");
    assert.equal(effectiveGemini(dir).model, "gemini-2.0-flash");
    process.env.GEMINI_API_KEY = "env-key";
    assert.equal(effectiveGemini(dir).key, "env-key");
    assert.equal(effectiveGemini(dir).source, "env");
    saveSettings(dir, { geminiKey: "file-key", geminiModel: "custom-model" });
    assert.equal(effectiveGemini(dir).key, "file-key");
    assert.equal(effectiveGemini(dir).source, "settings");
    assert.equal(effectiveGemini(dir).model, "custom-model");
  } finally {
    if (old === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = old;
    if (oldModel === undefined) delete process.env.GEMINI_MODEL; else process.env.GEMINI_MODEL = oldModel;
  }
});

test("logos save/load/delete with validation", () => {
  const dir = fresh();
  assert.deepEqual(loadLogos(dir), {});
  saveLogo(dir, "claude", PNG);
  assert.equal(loadLogos(dir).claude, PNG);
  assert.throws(() => saveLogo(dir, "bad name!", PNG), /bad agent name/);
  assert.throws(() => saveLogo(dir, "codex", "https://evil/x.png"), /data URL/);
  assert.throws(() => saveLogo(dir, "codex", "data:image/png;base64," + "A".repeat(500 * 1024)), /too large/);
  saveLogo(dir, "claude", null);
  assert.deepEqual(loadLogos(dir), {});
});
