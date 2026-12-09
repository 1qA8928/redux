#!/usr/bin/env node
// Stress probe for a RUNNING relay UI server. Local API only: zero model
// tokens (never triggers /api/run). Usage:
//   npm run ui            (in one terminal)
//   npm run stress        (in another)
const BASE = process.env.RELAY_UI_URL || "http://127.0.0.1:4173";
const PATHS = ["/api/healthz", "/api/status", "/api/brief", "/", "/styles.css", "/app.js"];
const TOTAL = parseInt(process.env.RELAY_STRESS_N || "240", 10);
const CONCURRENCY = parseInt(process.env.RELAY_STRESS_C || "24", 10);

async function timedFetch(path) {
  const t0 = performance.now();
  const r = await fetch(BASE + path);
  await r.text();
  return { path, ms: performance.now() - t0, ok: r.ok, status: r.status };
}

async function main() {
  console.log(`[stress] ${BASE}  n=${TOTAL} concurrency=${CONCURRENCY}`);
  const lat = [];
  let errors = 0, done = 0;
  const queue = Array.from({ length: TOTAL }, (_, i) => PATHS[i % PATHS.length]);
  async function worker() {
    while (queue.length) {
      const path = queue.shift();
      try {
        const r = await timedFetch(path);
        lat.push(r.ms);
        if (!r.ok) { errors++; console.log(`[stress] FAIL ${r.path} -> ${r.status}`); }
      } catch (e) { errors++; console.log(`[stress] ERR ${path}: ${e.message}`); }
      done++;
    }
  }
  const t0 = performance.now();
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  const wall = (performance.now() - t0) / 1000;
  lat.sort((a, b) => a - b);
  const pct = (p) => lat[Math.min(lat.length - 1, Math.floor(p * lat.length))]?.toFixed(1) ?? "-";
  console.log("[stress] +" + "-".repeat(46));
  console.log(`[stress] | requests   ${done}  errors ${errors}`);
  console.log(`[stress] | wall       ${wall.toFixed(2)}s  (${(done / wall).toFixed(1)} req/s)`);
  console.log(`[stress] | p50 ${pct(0.5)}ms  p95 ${pct(0.95)}ms  max ${lat[lat.length - 1]?.toFixed(1)}ms`);
  console.log("[stress] +" + "-".repeat(46));
  if (errors > 0) process.exit(1);
}
main();
