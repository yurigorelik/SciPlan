// The built-in administrator's password: when it switches that sign-in on, and
// how a username and password are checked against it.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import {
  MIN_ADMIN_PASSWORD_LENGTH,
  REFUSED_PASSWORD_DIGESTS,
  adminPasswordProblem,
  adminPasswordState,
  checkAdminCredentials,
  sameSecret,
} from "./adminPassword";

const GOOD = "correct horse battery staple";

test("with no password set the built-in administrator is off", () => {
  assert.deepEqual(adminPasswordState(undefined, []), { enabled: false, reason: "unset" });
  assert.deepEqual(adminPasswordState("", []), { enabled: false, reason: "unset" });
  // …and nothing signs in, including an empty password.
  for (const attempt of ["", "admin", "password", "undefined", "null"]) {
    assert.equal(checkAdminCredentials("admin", attempt, "admin", undefined), false);
    assert.equal(checkAdminCredentials("admin", attempt, "admin", ""), false);
  }
});

test("a password shorter than the minimum does not switch it on", () => {
  assert.equal(MIN_ADMIN_PASSWORD_LENGTH, 12);
  const short = "x".repeat(MIN_ADMIN_PASSWORD_LENGTH - 1);
  assert.deepEqual(adminPasswordState(short, []), { enabled: false, reason: "tooShort" });
  // Knowing the short password does not help: the sign-in is off.
  assert.equal(checkAdminCredentials("admin", short, "admin", short), false);
  assert.deepEqual(adminPasswordState("x".repeat(MIN_ADMIN_PASSWORD_LENGTH), []), { enabled: true });
});

test("a password that has been published is refused, however long it is", () => {
  const leaked = "this-one-was-in-a-readme";
  const digest = createHash("sha256").update(leaked, "utf8").digest("hex");
  assert.deepEqual(adminPasswordState(leaked, [digest]), { enabled: false, reason: "published" });
  assert.deepEqual(adminPasswordState(`${leaked}!`, [digest]), { enabled: true });
});

test("the example password that used to be published stays on the refused list", () => {
  // Only its digest is kept, so the password itself is not written here either.
  assert.equal(REFUSED_PASSWORD_DIGESTS.length, 1);
  assert.match(REFUSED_PASSWORD_DIGESTS[0], /^[0-9a-f]{64}$/);
});

test("the right username and password are accepted, and nothing else", () => {
  assert.equal(checkAdminCredentials("admin", GOOD, "admin", GOOD), true);

  const wrong: [string, string][] = [
    ["admin", ""],
    ["admin", GOOD.slice(0, -1)],
    ["admin", `${GOOD} `],
    ["admin", ` ${GOOD}`],
    ["admin", GOOD.toUpperCase()],
    ["admin", "x".repeat(GOOD.length)],
    ["", GOOD],
    ["Admin", GOOD],
    ["admin ", GOOD],
    ["administrator", GOOD],
    [GOOD, "admin"],
    ["admin", "admin"],
  ];
  for (const [username, password] of wrong) {
    assert.equal(
      checkAdminCredentials(username, password, "admin", GOOD),
      false,
      `accepted ${JSON.stringify([username, password])}`,
    );
  }
});

test("the comparison copes with any lengths and characters", () => {
  assert.equal(sameSecret("", ""), true);
  assert.equal(sameSecret("a", "a".repeat(10_000)), false);
  assert.equal(sameSecret("pässwörd-ünïcode-🔑", "pässwörd-ünïcode-🔑"), true);
  assert.equal(sameSecret("pässwörd-ünïcode-🔑", "password-unicode-🔑"), false);
  const unicode = "pässwörd-ünïcode-🔑";
  assert.equal(checkAdminCredentials("admin", unicode, "admin", unicode), true);
});

test("the explanation names the setting and what is wrong with it", () => {
  assert.equal(adminPasswordProblem({ enabled: true }), null);
  for (const reason of ["unset", "tooShort", "published"] as const) {
    const text = adminPasswordProblem({ enabled: false, reason });
    assert.match(text ?? "", /ADMIN_PASSWORD/);
    assert.match(text ?? "", /switched off/);
  }
  assert.match(adminPasswordProblem({ enabled: false, reason: "tooShort" }) ?? "", /12 characters/);
});
