// Zero-token project onboarding: infer goal + verify command from repo files.
// No network, no model calls — pure local file reads, so this never spends
// tokens and needs no human typing.
import { existsSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { loadConfig, toToml } from "./config.js";

const readJson = (p) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; } };
const readText = (p) => { try { return readFileSync(p, "utf8"); } catch { return ""; } };
const firstHeading = (md) => { const m = String(md).match(/^#\s+(.+?)\s*$/m); return m ? m[1].trim() : ""; };
const hasTestTarget = (p) => /^test\s*:/m.test(readText(p));

export function detectProject(repoDir) {
  const found = { language: "unknown", goal: "", verify_command: "", details: [] };
  const note = (s) => found.details.push(s);

  const pkg = readJson(join(repoDir, "package.json"));
  if (pkg) {
    found.language = "node";
    if (pkg.description && String(pkg.description).trim()) {
      found.goal = String(pkg.description).trim();
      note("goal: package.json description");
    }
    const scripts = pkg.scripts || {};
    if (scripts.test && !/no test specified/i.test(String(scripts.test))) {
      found.verify_command = "npm test";
      note("verify: package.json scripts.test");
    } else if (scripts.verify) {
      found.verify_command = "npm run verify";
      note("verify: package.json scripts.verify");
    }
  }
  if (existsSync(join(repoDir, "Cargo.toml"))) {
    if (found.language === "unknown") found.language = "rust"; else found.language += "+rust";
    if (!found.verify_command) { found.verify_command = "cargo test"; note("verify: Cargo.toml present"); }
  }
  if (existsSync(join(repoDir, "go.mod"))) {
    if (found.language === "unknown") found.language = "go"; else found.language += "+go";
    if (!found.verify_command) { found.verify_command = "go test ./..."; note("verify: go.mod present"); }
  }
  if (existsSync(join(repoDir, "requirements.txt")) || existsSync(join(repoDir, "pyproject.toml")) || existsSync(join(repoDir, "pytest.ini"))) {
    if (found.language === "unknown") found.language = "python"; else found.language += "+python";
    if (!found.verify_command) { found.verify_command = "pytest"; note("verify: python test config present"); }
  }
  if (existsSync(join(repoDir, "pom.xml"))) {
    if (found.language === "unknown") found.language = "java"; else found.language += "+java";
    if (!found.verify_command) { found.verify_command = "mvn -q test"; note("verify: pom.xml present"); }
  }
  if (existsSync(join(repoDir, "build.gradle")) || existsSync(join(repoDir, "build.gradle.kts"))) {
    if (found.language === "unknown") found.language = "java"; else found.language += "+java";
    if (!found.verify_command) { found.verify_command = "gradle test"; note("verify: gradle build file present"); }
  }
  if (readdirHas(repoDir, /\.csproj$/i) || readdirHas(repoDir, /\.sln$/i)) {
    if (found.language === "unknown") found.language = "dotnet"; else found.language += "+dotnet";
    if (!found.verify_command) { found.verify_command = "dotnet test"; note("verify: .NET project present"); }
  }
  if (!found.verify_command && hasTestTarget(join(repoDir, "Makefile"))) {
    found.verify_command = "make test";
    note("verify: Makefile test target");
  }
  if (!found.goal) {
    const h = firstHeading(readText(join(repoDir, "README.md"))) || firstHeading(readText(join(repoDir, "readme.md")));
    if (h) { found.goal = h; note("goal: README heading"); }
  }
  if (!found.goal && pkg && pkg.name) {
    found.goal = `Work on ${String(pkg.name)}`;
    note("goal: fallback from package.json name");
  }
  if (!found.goal) note("goal: not found — set it in HANDOFF.md");
  return found;
}

function readdirHas(dir, re) {
  try {
    return readdirSync(dir).some((f) => re.test(f));
  } catch { return false; }
}

// Write detection into relay.toml (+ HANDOFF.md goal line) when unset.
// Returns human-readable action strings for logs/UI.
export function applyDetection(repoDir, det) {
  const actions = [];
  const { config, exists } = loadConfig(repoDir);
  let changed = false;
  if (det.goal && (!exists || !config.goal || config.goal === "Describe the goal in HANDOFF.md")) {
    config.goal = det.goal;
    changed = true;
  }
  if (det.verify_command && !config.verify_command) {
    config.verify_command = det.verify_command;
    changed = true;
  }
  if (changed) {
    writeFileSync(join(repoDir, "relay.toml"), toToml(config));
    actions.push(exists ? "updated relay.toml from detection" : "wrote relay.toml from detection");
    if (det.goal) actions.push(`goal: ${det.goal}`);
    if (det.verify_command) actions.push(`verify: ${det.verify_command}`);
  }
  const hp = join(repoDir, "HANDOFF.md");
  if (existsSync(hp) && det.goal) {
    const t = readText(hp);
    if (/^Goal:\s*\(set the goal\)/m.test(t)) {
      writeFileSync(hp, t.replace(/^Goal:.*$/m, `Goal: ${det.goal}`));
      actions.push("goal written to HANDOFF.md");
    }
  }
  return actions;
}
