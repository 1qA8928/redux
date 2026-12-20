// Agent logo helpers. Pure functions (no DOM) so node tests can import them.
// `logos` is a {agentName: dataUrl} map from GET /api/logos (or /api/activity).
// No upload? Neutral initial fallback — never an emoji, never a remote URL.

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function logoFor(name, logos) {
  if (!logos || typeof logos !== "object") return "";
  const hit = logos[name];
  return typeof hit === "string" && hit.startsWith("data:image/") ? hit : "";
}

export function fallbackInitial(name) {
  const s = String(name || "?").trim();
  return (s[0] || "?").toUpperCase();
}

// Small inline badge: uploaded logo image, or a neutral initial tile.
export function badgeHtml(name, logos) {
  const url = logoFor(name, logos);
  const inner = url
    ? `<img class="agent-logo" src="${esc(url)}" alt="">`
    : `<span class="agent-fallback" aria-hidden="true">${esc(fallbackInitial(name))}</span>`;
  return `<span class="agent-badge">${inner}<span class="agent-badge-name">${esc(name)}</span></span>`;
}
