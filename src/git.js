import { spawn } from "node:child_process";

export function git(repo, args, opts = {}) {
  return new Promise((resolve) => {
    const child = spawn("git", args, { cwd: repo, shell: false });
    let out = "", err = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => resolve({ code: -1, stdout: out, stderr: String(e), args }));
    child.on("close", (code) => resolve({ code, stdout: out, stderr: err, args }));
    if (opts.input) { child.stdin.write(opts.input); child.stdin.end(); }
  });
}

export async function isRepo(repo) {
  return (await git(repo, ["rev-parse", "--is-inside-work-tree"])).code === 0;
}

export async function currentBranch(repo) {
  const r = await git(repo, ["branch", "--show-current"]);
  return r.stdout.trim();
}

export async function ensureBranch(repo, branch) {
  const cur = await currentBranch(repo);
  if (cur === branch) return { branch, created: false };
  const exists = (await git(repo, ["rev-parse", "--verify", `refs/heads/${branch}`])).code === 0;
  const r = exists ? await git(repo, ["checkout", branch]) : await git(repo, ["checkout", "-b", branch]);
  if (r.code !== 0) throw new Error(`Could not switch to branch ${branch}: ${r.stderr.trim()}`);
  return { branch, created: !exists };
}

export async function recentLog(repo, n = 20) {
  const r = await git(repo, ["log", `--oneline`, `-${n}`]);
  return r.code === 0 ? r.stdout.trim() : "(no commits yet)";
}

export async function diffStat(repo) {
  const staged = await git(repo, ["diff", "--cached", "--stat"]);
  const unstaged = await git(repo, ["diff", "--stat"]);
  const untracked = await git(repo, ["status", "--porcelain"]);
  const parts = [staged.stdout.trim(), unstaged.stdout.trim()].filter(Boolean);
  return { stat: parts.join("\n") || "(no changes)", status: untracked.stdout.trim() || "(clean)" };
}

const SECRET_RE = /(^|\/)\.env(\..+)?$|id_rsa|\.pem$|\.key$|credentials.*\.json$/i;
export function isSecretPath(p) {
  const clean = p.replace(/^"|"$/g, "").trim();
  if (/(^|\/)\.env\.example$/.test(clean)) return false;
  return SECRET_RE.test(clean);
}

// Snapshot half-finished work so a cut-off agent loses nothing.
// Secrets are never committed: they are unstaged after `git add -A`.
export async function snapshot(repo, message) {
  // .relay/ holds generated briefs (prompts); never commit them even if
  // the user forgot the .gitignore entry from `relay init`.
  await git(repo, ["add", "-A", "--", ".", ":!.relay", ":!.relay/**"]);
  const staged = await git(repo, ["diff", "--cached", "--name-only"]);
  const stagedFiles = staged.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const secrets = stagedFiles.filter(isSecretPath);
  if (secrets.length) await git(repo, ["reset", "-q", "--", ...secrets]);
  const check = await git(repo, ["diff", "--cached", "--quiet"]);
  if (check.code === 0) return { committed: false, secrets };
  // Identity may be unset on a fresh hackathon machine; fall back locally.
  const ident = await git(repo, ["config", "user.email"]);
  const cfgArgs = ident.stdout.trim() ? [] : ["-c", "user.name=relay", "-c", "user.email=relay@localhost"];
  const r = await git(repo, [...cfgArgs, "commit", "-q", "-m", message]);
  if (r.code !== 0) throw new Error(`Snapshot commit failed: ${r.stderr.trim() || r.stdout.trim()}`);
  return { committed: true, secrets, message };
}

export async function headSha(repo) {
  const r = await git(repo, ["rev-parse", "--short", "HEAD"]);
  return r.code === 0 ? r.stdout.trim() : "(no commits)";
}
