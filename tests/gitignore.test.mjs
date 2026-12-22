/* HomeForge .gitignore regression tests.
   HomeForge was the only one of the five current apps with no .gitignore,
   so generated output (mobile/www, node_modules, desktop/dist) and signing
   material could be committed by accident at the final source push.
   Copyright (c) A.R.J. All rights reserved. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const lines = fs.readFileSync(path.join(root, ".gitignore"), "utf8")
  .split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

test(".gitignore covers generated output and signing material", () => {
  for (const pattern of [
    "node_modules/", "mobile/www/", "mobile/android/", "desktop/dist/",
    "*.keystore", "*.jks", "key.properties", ".env",
  ]) {
    assert.ok(lines.includes(pattern), ".gitignore lists " + pattern);
  }
});

test(".gitignore never hides source or lockfiles", () => {
  for (const pattern of lines) {
    assert.ok(!/package(-lock)?\.json/.test(pattern),
      "lockfiles stay committed: " + pattern);
    assert.ok(!/^\*?\.(js|mjs|html|css|md|json)$/.test(pattern),
      "no blanket source pattern: " + pattern);
  }
});
