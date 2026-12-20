// relay dashboard client. Polling + SSE are local-only: zero model tokens.
import { badgeHtml } from "./logos.js";
const $ = (id) => document.getElementById(id);
const els = {
  viewDash: $("view-dashboard"), viewSettings: $("view-settings"),
  tabDash: $("btn-view-dash"), tabSettings: $("btn-view-settings"),
  pill: $("run-pill"), repoPath: $("repo-path"), branchHead: $("branch-head"),
  setup: $("setup-card"), agentList: $("agent-list"), goal: $("goal-input"),
  verify: $("verify-input"), maxRounds: $("maxrounds-input"), poll: $("poll-input"),
  relayNote: $("relay-note"),
  keyStatus: $("key-status"), keyInput: $("key-input"), keyNote: $("key-note"),
  modelInput: $("model-input"), maxEventsInput: $("maxevents-input"),
  summariesNote: $("summaries-note"),
  console: $("console"), summary: $("run-summary"),
  handoffStatus: $("handoff-status"), briefSize: $("brief-size"),
  handoffEditor: $("handoff-editor"), commits: $("commit-list"),
  legSelect: $("leg-select"), btnRun: $("btn-run"), btnRunLeg: $("btn-run-leg"),
  btnStop: $("btn-stop"),
  btnAutofill: $("btn-autofill"), btnDoctor: $("btn-doctor"),
  btnExport: $("btn-export"), btnImport: $("btn-import"),
  importFile: $("import-file"), doctorNote: $("doctor-note"),
  activityList: $("activity-list"), activityNote: $("activity-note"),
  btnSummarize: $("btn-summarize"), summaryList: $("summary-list"),
  summaryHint: $("summary-hint"),
};

let lastDoctor = null;

let lastStatus = null;
let editorDirty = false;
let agentLogos = {};
let currentView = "dash";

function showView(which) {
  currentView = which;
  const dash = which !== "settings";
  els.viewDash.classList.toggle("hidden", !dash);
  els.viewSettings.classList.toggle("hidden", dash);
  els.tabDash.classList.toggle("active", dash);
  els.tabSettings.classList.toggle("active", !dash);
  els.tabDash.removeAttribute("aria-current");
  els.tabSettings.removeAttribute("aria-current");
  (dash ? els.tabDash : els.tabSettings).setAttribute("aria-current", "page");
  if (!dash) loadSettings();
}

async function api(path, opts = {}) {
  const r = await fetch(path, { headers: { "Content-Type": "application/json" }, ...opts });
  const data = await r.json().catch(() => ({}));
  if (!r.ok && data.error) throw new Error(data.error);
  return data;
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function doctorDot(name) {
  if (!lastDoctor) return "";
  const d = lastDoctor.find((x) => x.name === name);
  if (!d || d.enabled === false) return "";
  const ok = d.found;
  const tip = ok ? `installed (${d.version})` : `not installed (${d.error || d.command + " missing"})`;
  return `<span class="${ok ? "dot-ok" : "dot-miss"}" title="${esc(tip)}">${ok ? "●" : "✗"}</span>`;
}

function renderAgents(status) {
  els.agentList.innerHTML = "";
  els.legSelect.innerHTML = "";
  status.agents.forEach((a, i) => {
    const li = document.createElement("li");
    li.className = "agent-item" + (a.enabled ? "" : " off");
    li.innerHTML = `
      <span class="agent-rank">${String(i + 1).padStart(2, "0")}</span>
      ${doctorDot(a.name)}
      <span>${badgeHtml(a.name, agentLogos)}<br><span class="agent-kind">${esc(a.kind)} · ${esc(a.command)}</span></span>
      <span class="agent-actions">
        <label class="icon-btn logo-upload" title="Upload logo for this agent (PNG/JPG/GIF/SVG, max 256KB)">img<input type="file" class="hidden logo-file" data-name="${esc(a.name)}" accept="image/png,image/jpeg,image/gif,image/svg+xml"></label>
        <button class="icon-btn" data-act="up" data-name="${esc(a.name)}" title="Move up" aria-label="Move ${esc(a.name)} up">↑</button>
        <button class="icon-btn" data-act="down" data-name="${esc(a.name)}" title="Move down" aria-label="Move ${esc(a.name)} down">↓</button>
        <button class="icon-btn" data-act="toggle" data-name="${esc(a.name)}" title="${a.enabled ? "Disable" : "Enable"}" aria-label="Toggle ${esc(a.name)}">${a.enabled ? "–" : "+"}</button>
      </span>`;
    els.agentList.appendChild(li);
    if (a.enabled) {
      const opt = document.createElement("option");
      opt.value = a.name; opt.textContent = a.name;
      els.legSelect.appendChild(opt);
    }
  });
}

function renderStatus(status) {
  lastStatus = status;
  els.repoPath.textContent = status.repo;
  els.branchHead.textContent = status.isRepo ? `${status.branch} @ ${status.head}` : "not a git repo yet";
  els.setup.classList.toggle("hidden", status.initialized);

  if (status.goal && document.activeElement !== els.goal) els.goal.value = status.goal;
  if (status.verifyCommand !== undefined && document.activeElement !== els.verify) els.verify.value = status.verifyCommand || "";
  if (status.maxRounds !== undefined && document.activeElement !== els.maxRounds) els.maxRounds.value = status.maxRounds;

  if (status.running) { els.pill.className = "pill pill-running"; els.pill.textContent = "running"; }
  else if (status.lastRun) { els.pill.className = "pill pill-done"; els.pill.textContent = status.lastRun.done ? "done" : "idle"; }
  else { els.pill.className = "pill pill-idle"; els.pill.textContent = "idle"; }
  els.btnRun.disabled = status.running || !status.initialized;
  els.btnRunLeg.disabled = status.running || !status.initialized;
  els.btnStop.disabled = !status.running;

  renderAgents(status);
  els.handoffStatus.textContent = `STATUS: ${status.handoff.status}`;

  if (!editorDirty && document.activeElement !== els.handoffEditor) {
    els.handoffEditor.value = status.handoff.raw || "";
  }
  els.commits.innerHTML = status.log.length
    ? status.log.map((l) => {
        const [sha, ...rest] = l.split(" ");
        return `<li><span class="sha">${esc(sha)}</span> ${esc(rest.join(" "))}</li>`;
      }).join("")
    : `<li class="dim">no commits yet</li>`;

  if (status.lastRun?.summary?.length) {
    els.summary.textContent = status.lastRun.summary.map((s) => `#${s.round} ${s.agent} — ${s.outcome} (${s.detail})`).join("\n");
    els.summary.classList.remove("dim");
  } else if (status.lastRun?.error) {
    els.summary.textContent = `last run error: ${status.lastRun.error}`;
  }
}

async function refreshBriefSize() {
  try {
    const b = await api("/api/brief");
    els.briefSize.textContent = `next-agent brief ≈ ${b.estTokens} tokens · ${b.chars} chars (estimates: ceil(chars/4); typical 500–1,000)`;
  } catch { els.briefSize.textContent = "brief ≈ —"; }
}

function fmtTime(t) {
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? String(t ?? "") : d.toLocaleString();
}

function describeEvent(e) {
  const bits = [e.kind];
  if (e.outcome && e.outcome !== "null") bits.push(e.outcome);
  if (e.detail) bits.push(`\u2014 ${e.detail}`);
  return bits.join(" ");
}

async function refreshActivity() {
  try {
    const { events, count, logos } = await api("/api/activity");
    if (logos && JSON.stringify(logos) !== JSON.stringify(agentLogos)) {
      agentLogos = logos;
      if (lastStatus) renderAgents(lastStatus);
    }
    els.activityNote.textContent = count
      ? `${count} event${count === 1 ? "" : "s"} (newest first, local + free)`
      : "";
    els.activityList.innerHTML = events.length
      ? events.map((e) => `<li><span class="sha">${esc(fmtTime(e.t))}</span> ${badgeHtml(e.agent || "?", agentLogos)} · ${esc(describeEvent(e))}</li>`).join("")
      : `<li class="dim">no activity yet \u2014 press Run</li>`;
  } catch { /* panel keeps its last state when the server is unreachable */ }
}

async function loadSettings() {
  try {
    const s = await api("/api/settings");
    els.keyStatus.textContent = s.gemini.configured
      ? `key: ${s.gemini.hint} (from ${s.gemini.source})`
      : "key: not set";
    if (document.activeElement !== els.modelInput) els.modelInput.value = s.gemini.model || "";
    if (document.activeElement !== els.maxEventsInput) els.maxEventsInput.value = s.summarize.maxEvents;
    if (document.activeElement !== els.maxRounds) els.maxRounds.value = s.relay.maxRounds;
    if (document.activeElement !== els.poll) els.poll.value = s.relay.pollIntervalSecs;
  } catch (e) {
    els.keyStatus.textContent = `settings error: ${e.message}`;
  }
}

async function refresh() {
  try {
    const status = await api("/api/status");
    renderStatus(status);
    await refreshBriefSize();
    await refreshActivity();
    if (currentView === "settings") await loadSettings();
  } catch (e) {
    els.repoPath.textContent = `server error: ${e.message}`;
  }
}

// SSE live console
function appendConsole(text) {
  const nearBottom = els.console.scrollHeight - els.console.scrollTop - els.console.clientHeight < 40;
  els.console.textContent += text;
  if (nearBottom) els.console.scrollTop = els.console.scrollHeight;
}
const es = new EventSource("/api/events");
es.onmessage = (ev) => {
  try { appendConsole(JSON.parse(ev.data).line); } catch { appendConsole(ev.data); }
};
es.onerror = () => { /* browser retries automatically */ };

// actions
els.agentList.addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-act]");
  if (!btn) return;
  const { act, name } = btn.dataset;
  try {
    if (act === "toggle") {
      const a = lastStatus.agents.find((x) => x.name === name);
      await api("/api/agent-toggle", { method: "POST", body: JSON.stringify({ name, enabled: !a.enabled }) });
    } else {
      await api("/api/agent-move", { method: "POST", body: JSON.stringify({ name, dir: act }) });
    }
    await refresh();
  } catch (err) { appendConsole(`[ui] ${err.message}\n`); }
});

$("btn-init").addEventListener("click", async () => {
  appendConsole("[ui] initializing workspace…\n");
  await api("/api/init-repo", { method: "POST", body: JSON.stringify({ goal: $("setup-goal").value }) });
  editorDirty = false;
  await refresh();
});

els.btnRun.addEventListener("click", async () => {
  appendConsole("[ui] starting full relay — this spends model tokens via your agent CLIs\n");
  await api("/api/run", { method: "POST", body: JSON.stringify({}) });
  await refresh();
});

els.btnRunLeg.addEventListener("click", async () => {
  const agent = els.legSelect.value;
  if (!agent) return;
  appendConsole(`[ui] starting one turn: ${agent} — this spends that agent's tokens\n`);
  await api("/api/run", { method: "POST", body: JSON.stringify({ agent }) });
  await refresh();
});

els.btnAutofill.addEventListener("click", async () => {
  try {
    const det = await api("/api/detect");
    if (!det.goal && !det.verify_command) { appendConsole("[ui] nothing auto-detectable here — type the goal yourself\n"); return; }
    await api("/api/goal", { method: "POST", body: JSON.stringify({ goal: det.goal || els.goal.value, verifyCommand: det.verify_command || els.verify.value }) });
    appendConsole(`[ui] auto-filled from your project files: goal + verify (${det.details.join("; ")})\n`);
    await refresh();
  } catch (err) { appendConsole(`[ui] ${err.message}\n`); }
});

els.btnDoctor.addEventListener("click", async () => {
  try {
    const { agents } = await api("/api/doctor");
    lastDoctor = agents;
    if (lastStatus) renderAgents(lastStatus);
    const missing = agents.filter((a) => a.enabled !== false && !a.found);
    els.doctorNote.textContent = missing.length
      ? `Missing: ${missing.map((a) => a.name).join(", ")} — install + sign in, or disable that row.`
      : "All enabled agents are installed. Green means ready.";
    appendConsole(`[ui] install check done — ${agents.filter((a) => a.found).length}/${agents.filter((a) => a.enabled !== false).length} enabled agents ready (zero tokens used)\n`);
  } catch (err) { appendConsole(`[ui] ${err.message}\n`); }
});

els.btnExport.addEventListener("click", async () => {
  try {
    const bundle = await api("/api/export");
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "redux-bundle.json";
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    appendConsole("[ui] relay state exported — import this file on the other project (zero tokens used)\n");
  } catch (err) { appendConsole(`[ui] ${err.message}\n`); }
});

els.btnImport.addEventListener("click", () => els.importFile.click());
els.importFile.addEventListener("change", async () => {
  const file = els.importFile.files[0];
  if (!file) return;
  try {
    const bundle = JSON.parse(await file.text());
    const { actions } = await api("/api/import", { method: "POST", body: JSON.stringify({ bundle }) });
    appendConsole(`[ui] imported: ${actions.join("; ")}\n`);
    editorDirty = false;
    await refresh();
  } catch (err) { appendConsole(`[ui] import failed: ${err.message}\n`); }
  els.importFile.value = "";
});

els.btnSummarize.addEventListener("click", async () => {
  appendConsole("[ui] summarizing recent activity…\n");
  els.summaryList.innerHTML = "";
  try {
    const { bullets, model, eventsUsed } = await api("/api/summarize", { method: "POST", body: JSON.stringify({}) });
    els.summaryHint.classList.add("hidden");
    els.summaryList.innerHTML = bullets.length
      ? bullets.map((b) => `<li>${esc(b)}</li>`).join("")
      : `<li class="dim">no bullets returned (${esc(model)}, ${eventsUsed} events)</li>`;
    appendConsole(`[ui] summary done — ${bullets.length} bullets from ${eventsUsed} events (${model})\n`);
  } catch (err) {
    els.summaryHint.classList.remove("hidden");
    els.summaryHint.textContent = err.message;
    appendConsole(`[ui] summarize failed: ${err.message}\n`);
  }
});

els.btnStop.addEventListener("click", async () => {
  await api("/api/stop", { method: "POST", body: "{}" });
  appendConsole("[ui] stop requested\n");
  setTimeout(refresh, 800);
});

$("btn-save-goal").addEventListener("click", async () => {
  await api("/api/goal", { method: "POST", body: JSON.stringify({ goal: els.goal.value, verifyCommand: els.verify.value }) });
  appendConsole("[ui] goal + verify command saved\n");
  await refresh();
});

els.tabDash.addEventListener("click", () => showView("dash"));
els.tabSettings.addEventListener("click", () => showView("settings"));
$("btn-open-settings").addEventListener("click", () => showView("settings"));
$("btn-open-settings-2").addEventListener("click", () => showView("settings"));

$("btn-save-relay").addEventListener("click", async () => {
  try {
    await api("/api/settings", { method: "POST", body: JSON.stringify({ maxRounds: +els.maxRounds.value, pollIntervalSecs: +els.poll.value }) });
    els.relayNote.textContent = "saved";
    appendConsole("[ui] relay knobs saved\n");
    await refresh();
  } catch (err) { els.relayNote.textContent = err.message; }
});

$("btn-key-show").addEventListener("click", () => {
  const show = els.keyInput.type === "password";
  els.keyInput.type = show ? "text" : "password";
  $("btn-key-show").textContent = show ? "Hide" : "Show";
});

$("btn-key-reveal").addEventListener("click", async () => {
  try {
    const s = await api("/api/settings?reveal=1");
    els.keyInput.value = s.gemini.key || "";
    els.keyNote.textContent = s.gemini.configured ? `loaded from ${s.gemini.source}` : "no key stored";
  } catch (err) { els.keyNote.textContent = err.message; }
});

$("btn-key-save").addEventListener("click", async () => {
  try {
    await api("/api/settings", { method: "POST", body: JSON.stringify({ geminiKey: els.keyInput.value }) });
    els.keyInput.value = "";
    els.keyNote.textContent = "saved";
    appendConsole("[ui] gemini key saved locally (never leaves this machine)\n");
    await loadSettings();
  } catch (err) { els.keyNote.textContent = err.message; }
});

$("btn-key-clear").addEventListener("click", async () => {
  try {
    await api("/api/settings", { method: "POST", body: JSON.stringify({ geminiKey: "" }) });
    els.keyInput.value = "";
    els.keyNote.textContent = "cleared";
    await loadSettings();
  } catch (err) { els.keyNote.textContent = err.message; }
});

$("btn-save-summaries").addEventListener("click", async () => {
  try {
    await api("/api/settings", { method: "POST", body: JSON.stringify({ geminiModel: els.modelInput.value, summarizeMaxEvents: +els.maxEventsInput.value }) });
    els.summariesNote.textContent = "saved";
    await loadSettings();
  } catch (err) { els.summariesNote.textContent = err.message; }
});

// Logo uploads (one file input per agent row, wired by delegation).
els.agentList.addEventListener("change", async (e) => {
  const input = e.target.closest("input.logo-file");
  if (!input || !input.files.length) return;
  const name = input.dataset.name;
  const file = input.files[0];
  try {
    if (file.size > 256 * 1024) throw new Error("logo is too large (max 256KB)");
    const dataUrl = await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(new Error("could not read file"));
      r.readAsDataURL(file);
    });
    const { logos } = await api("/api/logos", { method: "POST", body: JSON.stringify({ name, dataUrl }) });
    agentLogos = logos;
    appendConsole(`[ui] logo saved for ${name}\n`);
    await refresh();
  } catch (err) { appendConsole(`[ui] logo upload failed: ${err.message}\n`); }
  input.value = "";
});

els.handoffEditor.addEventListener("input", () => { editorDirty = true; $("save-note").textContent = "unsaved changes"; });
$("btn-save-handoff").addEventListener("click", async () => {
  await api("/api/handoff", { method: "POST", body: JSON.stringify({ raw: els.handoffEditor.value }) });
  editorDirty = false;
  $("save-note").textContent = "saved";
  await refreshBriefSize();
});

refresh();
setInterval(refresh, 4000);
