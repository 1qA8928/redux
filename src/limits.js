// Per-agent limit detection. Exit code alone never classifies a limit:
// every CLI can exit 0 without doing the work, and exit 1 for many reasons.
// Rule (matches Claude Code headless guidance): only scan error text when
// the run already failed (non-zero exit or is_error in structured output).

const LIMIT_RE = /usage[_ ]limit|rate[._ -]?limit|resource exhau|too many requests|429|quota|hit your (weekly|.*) limit|limit reached|insufficient_quota/i;
const AUTH_RE = /failed to authenticate|oauth.*(expired|session)|invalid api key|unauthorized|401\b|sign.?in.*required|run .* login/i;

export function classifyFailure({ exitCode, output = "", isError = false }) {
  const failed = exitCode !== 0 || isError;
  if (!failed) return "ok";
  if (AUTH_RE.test(output)) return "auth";
  if (LIMIT_RE.test(output)) return "limit";
  return "error";
}

export function parseWaitSeconds(output = "", now = Date.now()) {
  let m = output.match(/wait[_ ]seconds?\s*[:=]?\s*(\d+)/i);
  if (m) return parseInt(m[1], 10);
  m = output.match(/retry-after\s*[:=]?\s*(\d+)/i);
  if (m) return parseInt(m[1], 10);
  m = output.match(/resets? in\s+(\d+)\s*(h|hour)/i);
  if (m) return parseInt(m[1], 10) * 3600;
  m = output.match(/resets? in\s+(\d+)\s*(m|min)/i);
  if (m) return parseInt(m[1], 10) * 60;
  m = output.match(/resets? at\s+(\d{1,2}):(\d{2})/i);
  if (m) {
    const d = new Date(now);
    d.setHours(parseInt(m[1], 10), parseInt(m[2], 10), 0, 0);
    if (d.getTime() <= now) d.setDate(d.getDate() + 1);
    return Math.max(0, Math.round((d.getTime() - now) / 1000));
  }
  return null;
}

// Muse exposes `muse usage --json` (no model turn needed). Shapes vary by
// version, so walk the object tolerantly: any usedPercent >= 100 under a
// window/weekly key, plus its resetsAtMs sibling, means exhausted.
export function parseMuseUsage(jsonText) {
  let data;
  try { data = JSON.parse(jsonText); } catch { return { exhausted: false, resetInSecs: null, raw: null }; }
  let exhausted = false, resetInSecs = null;
  const walk = (v) => {
    if (!v || typeof v !== "object") return;
    if (typeof v.usedPercent === "number" && v.usedPercent >= 100) {
      exhausted = true;
      if (typeof v.resetsAtMs === "number") {
        resetInSecs = Math.max(0, Math.round((v.resetsAtMs - Date.now()) / 1000));
      }
    }
    for (const child of Object.values(v)) walk(child);
  };
  walk(data);
  return { exhausted, resetInSecs, raw: data };
}
