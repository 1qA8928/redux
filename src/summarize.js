// Gemini summarizer for relay activity. Zero dependencies (global fetch).
// Key comes ONLY from env GEMINI_API_KEY — never a file, never committed.
// Model from env GEMINI_MODEL, default gemini-2.0-flash (free tier).

export const GEMINI_DEFAULT_MODEL = "gemini-2.0-flash";
export const NO_KEY_MESSAGE = "summaries need a free GEMINI_API_KEY (see README)";

export function geminiModel() {
  return process.env.GEMINI_MODEL || GEMINI_DEFAULT_MODEL;
}

export function geminiKey() {
  return process.env.GEMINI_API_KEY || "";
}

// `events` is chronological (oldest first); the most recent `maxEvents`
// are used so a long log still fits the prompt.
export function buildPrompt(events) {
  const lines = events.map((e) => JSON.stringify({
    t: e.t,
    agent: e.agent,
    kind: e.kind,
    outcome: e.outcome,
    detail: e.detail,
  }));
  return [
    "Summarize this coding-relay activity as short bullets.",
    "Each bullet names what happened + which agent + the time.",
    "One bullet per line, no preamble, no numbering.",
    "",
    ...lines,
  ].join("\n");
}

// One bullet per non-empty line; strip common bullet/number prefixes.
export function parseBullets(text) {
  return String(text || "")
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/^([-*•>]|\d+[.)])\s+/, "").trim())
    .filter(Boolean);
}

export async function summarizeWithGemini(events, {
  maxEvents = 50,
  fetchImpl = globalThis.fetch,
  apiKey = geminiKey(),
  model = geminiModel(),
} = {}) {
  if (!apiKey) {
    const err = new Error(NO_KEY_MESSAGE);
    err.code = "NO_KEY";
    throw err;
  }
  const n = Math.max(1, Math.floor(maxEvents) || 50);
  const used = events.slice(-n);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const body = JSON.stringify({ contents: [{ parts: [{ text: buildPrompt(used) }] }] });
  let res;
  try {
    res = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
  } catch (e) {
    const err = new Error(`gemini request failed: ${e.message}`);
    err.code = "UPSTREAM";
    throw err;
  }
  if (!res.ok) {
    let extra = "";
    try {
      const t = await res.text();
      if (t) extra = `: ${t.slice(0, 300)}`;
    } catch {
      /* ignore body-read failure */
    }
    const err = new Error(`gemini HTTP ${res.status}${extra}`);
    err.code = "UPSTREAM";
    throw err;
  }
  let data;
  try {
    data = await res.json();
  } catch (e) {
    const err = new Error(`gemini bad JSON: ${e.message}`);
    err.code = "UPSTREAM";
    throw err;
  }
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
  return { bullets: parseBullets(text), model, eventsUsed: used.length };
}
