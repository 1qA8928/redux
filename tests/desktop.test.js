import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDesktopArgs, findBrowser, browserError } from "../src/desktop.js";

test("desktop args: defaults point at demo-project, port 4173", () => {
  const o = parseDesktopArgs([]);
  assert.equal(o.port, 4173);
  assert.equal(o.host, "127.0.0.1");
  assert.match(o.repo, /demo-project$/);
  assert.equal(o.browser, "auto");
  assert.equal(o.noBrowser, false);
});

test("desktop args: flags override defaults", () => {
  const o = parseDesktopArgs(["--port=9999", "--host=0.0.0.0", "--repo=C:\\x", "--browser=chrome", "--no-browser"]);
  assert.equal(o.port, 9999);
  assert.equal(o.host, "0.0.0.0");
  assert.equal(o.repo, "C:\\x");
  assert.equal(o.browser, "chrome");
  assert.equal(o.noBrowser, true);
});

test("desktop args: -h counts as help", () => {
  assert.equal(parseDesktopArgs(["-h"]).help, true);
  assert.equal(parseDesktopArgs(["--help"]).help, true);
});

test("desktop browser validation accepts known names, rejects the rest", () => {
  for (const ok of ["auto", "edge", "chrome", "default"]) assert.equal(browserError(ok), null);
  assert.match(browserError("firefox"), /unknown --browser/);
});

test("desktop browser probe returns a usable shape or null", () => {
  const found = findBrowser("auto");
  assert.ok(found === null || (typeof found.path === "string" && found.path.length > 0));
  if (found) assert.ok(["edge", "chrome"].includes(found.name));
});
