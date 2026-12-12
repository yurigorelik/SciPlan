// With nothing configured there is no administrator: no address is one, and
// the built-in administrator cannot sign in. Earlier versions fell back to an
// address and a password written in the source; this guards against that
// coming back.

import assert from "node:assert/strict";
import { test } from "node:test";

delete process.env.ADMIN_EMAILS;
delete process.env.ADMIN_PASSWORD;
delete process.env.ADMIN_USERNAME;
delete process.env.ADMIN_EMAIL;
delete process.env.AUTH_MICROSOFT_TENANT;

test("no address is an administrator unless ADMIN_EMAILS names it", async () => {
  const { ADMIN_EMAILS, isAdminEmail, isVouchedAdmin } = await import("./admin");
  assert.deepEqual(ADMIN_EMAILS, []);
  assert.equal(isAdminEmail("anyone@example.org"), false);
  assert.equal(
    isVouchedAdmin("anyone@example.org", { provider: "google" }, { email: "anyone@example.org", email_verified: true }),
    false,
  );
});

test("the built-in administrator cannot sign in unless ADMIN_PASSWORD is set", async () => {
  const { ADMIN_USERNAME } = await import("./admin");
  const { adminPasswordState, checkAdminCredentials } = await import("./adminPassword");
  assert.equal(ADMIN_USERNAME, "admin");
  assert.deepEqual(adminPasswordState(), { enabled: false, reason: "unset" });
  for (const attempt of ["", "admin", "password", "changeme", "sciplan"]) {
    assert.equal(checkAdminCredentials(ADMIN_USERNAME, attempt, ADMIN_USERNAME), false);
  }
});
