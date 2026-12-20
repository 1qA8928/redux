import { test } from "node:test";
import assert from "node:assert/strict";
import { logoFor, fallbackInitial, badgeHtml } from "../public/logos.js";

const PNG = "data:image/png;base64,AAA";

test("logoFor returns the data URL or empty", () => {
  assert.equal(logoFor("claude", { claude: PNG }), PNG);
  assert.equal(logoFor("claude", {}), "");
  assert.equal(logoFor("claude", null), "");
  assert.equal(logoFor("claude", { claude: "https://x/y.png" }), "");
});

test("fallbackInitial is the uppercased first letter", () => {
  assert.equal(fallbackInitial("claude"), "C");
  assert.equal(fallbackInitial(""), "?");
  assert.equal(fallbackInitial(null), "?");
});

test("badgeHtml escapes names and prefers uploaded logos", () => {
  const withLogo = badgeHtml("claude", { claude: PNG });
  assert.match(withLogo, /<img class="agent-logo"/);
  assert.match(withLogo, />claude</);
  const bare = badgeHtml("<script>alert(1)</script>", {});
  assert.doesNotMatch(bare, /<script>/);
  assert.match(bare, /agent-fallback/);
});
