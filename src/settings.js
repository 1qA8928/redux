// Local-only settings store. Lives in <repo>/.relay/ (git-ignored, never
// exported), so secrets and logos stay on this machine. Zero dependencies.
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { GEMINI_DEFAULT_MODEL } from "./summarize.js";

export const SETTINGS_FILE = "settings.json";
export const LOGOS_FILE = "logos.json";
// Decoded image cap keeps one upload from bloating the JSON store.
export const MAX_LOGO_BYTES = 256 * 1024;
const DATA_URL_RE = /^data:image\/(png|jpeg|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/;
const NAME_RE = /^[A-Za-z0-9_-]{1,40}$/;

const settingsPath = (repoDir) => join(repoDir, ".relay", SETTINGS_FILE);
const logosPath = (repoDir) => join(repoDir, ".relay", LOGOS_FILE);

export function defaultSettings() {
  return { geminiKey: "", geminiModel: "", summarizeMaxEvents: 50 };
}

function readJson(path, fallback) {
  try {
    if (!existsSync(path)) return fallback;
    const data = JSON.parse(readFileSync(path, "utf8"));
    return data && typeof data === "object" ? data : fallback;
  } catch {
    return fallback;
  }
}

export function loadSettings(repoDir) {
  return { ...defaultSettings(), ...readJson(settingsPath(repoDir), {}) };
}

function assertString(value, name, max) {
  if (typeof value !== "string") throw new Error(`${name} must be a string`);
  if (value.length > max) throw new Error(`${name} is too long (max ${max} chars)`);
}

// Partial update; unknown keys are ignored so old clients stay compatible.
export function saveSettings(repoDir, patch = {}) {
  const next = loadSettings(repoDir);
  if (patch.geminiKey !== undefined) {
    assertString(patch.geminiKey, "geminiKey", 500);
    next.geminiKey = patch.geminiKey.trim();
  }
  if (patch.geminiModel !== undefined) {
    assertString(patch.geminiModel, "geminiModel", 100);
    next.geminiModel = patch.geminiModel.trim();
  }
  if (patch.summarizeMaxEvents !== undefined) {
    const n = Number(patch.summarizeMaxEvents);
    if (!Number.isInteger(n) || n < 1 || n > 200) {
      throw new Error("summarizeMaxEvents must be an integer 1–200");
    }
    next.summarizeMaxEvents = n;
  }
  mkdirSync(join(repoDir, ".relay"), { recursive: true });
  writeFileSync(settingsPath(repoDir), JSON.stringify(next, null, 2));
  return next;
}

// Stored key wins when set; otherwise the environment; otherwise empty.
// The effective key is only ever sent to Gemini or to a reveal request.
export function effectiveGemini(repoDir) {
  const stored = loadSettings(repoDir);
  const key = stored.geminiKey || process.env.GEMINI_API_KEY || "";
  const source = stored.geminiKey ? "settings" : (process.env.GEMINI_API_KEY ? "env" : "none");
  const model = stored.geminiModel || process.env.GEMINI_MODEL || GEMINI_DEFAULT_MODEL;
  return { key, model, source, maxEvents: stored.summarizeMaxEvents };
}

export function maskKey(key) {
  const k = String(key || "");
  if (k.length <= 8) return "••••";
  return `${k.slice(0, 4)}••••${k.slice(-4)}`;
}

export function loadLogos(repoDir) {
  const data = readJson(logosPath(repoDir), {});
  return data && typeof data === "object" ? data : {};
}

// dataUrl null/"" deletes the logo for that agent.
export function saveLogo(repoDir, name, dataUrl) {
  if (!NAME_RE.test(String(name || ""))) throw new Error("bad agent name for logo");
  const logos = loadLogos(repoDir);
  if (!dataUrl) {
    delete logos[name];
  } else {
    if (typeof dataUrl !== "string" || !DATA_URL_RE.test(dataUrl)) {
      throw new Error("logo must be a PNG/JPEG/GIF/SVG data URL");
    }
    const bytes = Buffer.byteLength(dataUrl, "utf8");
    if (bytes > 400 * 1024) throw new Error(`logo is too large (max ~${MAX_LOGO_BYTES / 1024}KB image)`);
    logos[name] = dataUrl;
  }
  mkdirSync(join(repoDir, ".relay"), { recursive: true });
  writeFileSync(logosPath(repoDir), JSON.stringify(logos));
  return logos;
}
