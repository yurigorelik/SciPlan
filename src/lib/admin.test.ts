// Who becomes an administrator by address, and when a provider's word about an
// address is good enough to act on.
//
// `admin.ts` reads its settings when it is first loaded, so they are set here
// before it is imported.

import assert from "node:assert/strict";
import { test } from "node:test";

process.env.ADMIN_EMAILS = " Owner@Example.org , second@example.org,, ";
delete process.env.ADMIN_EMAIL;
delete process.env.AUTH_MICROSOFT_TENANT;

const load = () => import("./admin");

const GOOGLE = { provider: "google", type: "oidc" };
const MICROSOFT = { provider: "microsoft-entra-id", type: "oidc" };
const PASSWORD = { provider: "credentials", type: "credentials" };

test("the list of administrator addresses is trimmed and compared without case", async () => {
  const { ADMIN_EMAILS, isAdminEmail, parseAdminEmails } = await load();
  assert.deepEqual(ADMIN_EMAILS, ["owner@example.org", "second@example.org"]);
  assert.equal(isAdminEmail("OWNER@example.org"), true);
  assert.equal(isAdminEmail("second@example.org"), true);
  assert.equal(isAdminEmail("someone@example.org"), false);
  assert.equal(isAdminEmail(""), false);
  assert.equal(isAdminEmail(null), false);
  assert.equal(isAdminEmail(undefined), false);

  assert.deepEqual(parseAdminEmails(undefined), []);
  assert.deepEqual(parseAdminEmails(null), []);
  assert.deepEqual(parseAdminEmails(""), []);
  assert.deepEqual(parseAdminEmails(" , ,"), []);
});

test("Google vouches for an address only when it reports it as verified", async () => {
  const { vouchedEmail } = await load();
  assert.equal(vouchedEmail(GOOGLE, { email: "Owner@Example.org", email_verified: true }), "owner@example.org");
  assert.equal(vouchedEmail(GOOGLE, { email: "owner@example.org", email_verified: "true" }), "owner@example.org");
  assert.equal(vouchedEmail(GOOGLE, { email: "owner@example.org", email_verified: false }), null);
  assert.equal(vouchedEmail(GOOGLE, { email: "owner@example.org", email_verified: "false" }), null);
  assert.equal(vouchedEmail(GOOGLE, { email: "owner@example.org" }), null);
  assert.equal(vouchedEmail(GOOGLE, { email_verified: true }), null);
  assert.equal(vouchedEmail(GOOGLE, { email: "", email_verified: true }), null);
  assert.equal(vouchedEmail(GOOGLE, { email: 42, email_verified: true }), null);
});

test("Microsoft vouches only for one named directory, or with its own verified claim", async () => {
  const { microsoftLimitedToOneDirectory, vouchedEmail } = await load();
  const profile = { email: "owner@example.org" };

  // Endpoints open to any directory: the address alone proves nothing.
  for (const open of [undefined, "", "  ", "common", "Common", "organizations", "consumers"]) {
    assert.equal(microsoftLimitedToOneDirectory(open), false, String(open));
    assert.equal(vouchedEmail(MICROSOFT, profile, open), null, String(open));
    assert.equal(vouchedEmail(MICROSOFT, { ...profile, xms_edov: false }, open), null, String(open));
    assert.equal(vouchedEmail(MICROSOFT, { ...profile, xms_edov: true }, open), "owner@example.org", String(open));
    // A claim Microsoft does not issue is not taken as proof.
    assert.equal(vouchedEmail(MICROSOFT, { ...profile, email_verified: true }, open), null, String(open));
  }

  // Anything else names one directory.
  for (const tenant of ["8eaef023-2b34-4da1-9baa-8bc8c9d6a490", "example.org"]) {
    assert.equal(microsoftLimitedToOneDirectory(tenant), true);
    assert.equal(vouchedEmail(MICROSOFT, profile, tenant), "owner@example.org");
  }
  assert.equal(vouchedEmail(MICROSOFT, {}, "example.org"), null);
});

test("nothing else vouches for an address", async () => {
  const { vouchedEmail } = await load();
  const profile = { email: "owner@example.org", email_verified: true, xms_edov: true };
  assert.equal(vouchedEmail(PASSWORD, profile), null);
  assert.equal(vouchedEmail({ provider: "github", type: "oauth" }, profile), null);
  assert.equal(vouchedEmail(null, profile), null);
  assert.equal(vouchedEmail(undefined, profile), null);
  assert.equal(vouchedEmail(GOOGLE, null), null);
  assert.equal(vouchedEmail(GOOGLE, undefined), null);
});

test("an address in the list is an administrator only when it was vouched for", async () => {
  const { isVouchedAdmin } = await load();
  const verified = { email: "owner@example.org", email_verified: true };

  assert.equal(isVouchedAdmin("owner@example.org", GOOGLE, verified), true);
  assert.equal(isVouchedAdmin("Owner@Example.org", GOOGLE, verified), true);
  // Listed, but the provider does not vouch for it.
  assert.equal(isVouchedAdmin("owner@example.org", GOOGLE, { ...verified, email_verified: false }), false);
  assert.equal(isVouchedAdmin("owner@example.org", MICROSOFT, { email: "owner@example.org" }), false);
  assert.equal(isVouchedAdmin("owner@example.org", PASSWORD, undefined), false);
  // Vouched for, but not listed.
  assert.equal(
    isVouchedAdmin("someone@example.org", GOOGLE, { email: "someone@example.org", email_verified: true }),
    false,
  );
  // The provider vouches for a different address from the account's.
  assert.equal(
    isVouchedAdmin("owner@example.org", GOOGLE, { email: "someone@example.org", email_verified: true }),
    false,
  );
  assert.equal(
    isVouchedAdmin("someone@example.org", GOOGLE, verified),
    false,
  );
  assert.equal(isVouchedAdmin(null, GOOGLE, verified), false);
  assert.equal(isVouchedAdmin("", GOOGLE, verified), false);
});

test("the built-in administrator's address cannot be claimed through a provider", async () => {
  const { ADMIN_EMAIL, mayUseAddress } = await load();
  assert.equal(ADMIN_EMAIL, "admin@sciplan.local");
  const claimed = { email: "Admin@SciPlan.local" };

  // The password sign-in is not affected.
  assert.equal(mayUseAddress([ADMIN_EMAIL], PASSWORD, undefined), true);
  // Ordinary addresses are not affected, vouched for or not.
  assert.equal(mayUseAddress(["someone@example.org", "someone@example.org"], MICROSOFT, { email: "someone@example.org" }), true);
  assert.equal(mayUseAddress([null, undefined], GOOGLE, {}), true);

  // A provider that does not vouch for the address is refused, whether the
  // address comes from the provider or from an account linked earlier.
  assert.equal(mayUseAddress([undefined, claimed.email], MICROSOFT, claimed), false);
  assert.equal(mayUseAddress([ADMIN_EMAIL, "other@example.org"], MICROSOFT, { email: "other@example.org" }), false);
  assert.equal(mayUseAddress([claimed.email], GOOGLE, { ...claimed, email_verified: false }), false);
  assert.equal(mayUseAddress([` ${ADMIN_EMAIL} `], GOOGLE, { ...claimed }), false);
  // A linked account whose provider now vouches for some other address.
  assert.equal(
    mayUseAddress([ADMIN_EMAIL, "other@example.org"], GOOGLE, { email: "other@example.org", email_verified: true }),
    false,
  );

  // Only a provider that vouches for that very address may use it.
  assert.equal(mayUseAddress([claimed.email], GOOGLE, { ...claimed, email_verified: true }), true);
});

test("the mark of a password depends on the password and on the session secret, and is not the password", async () => {
  const { builtInAdminMark } = await load();
  const mark = await builtInAdminMark("a-password-of-our-own", "secret-one");
  assert.match(String(mark), /^[0-9a-f]{64}$/);
  // The same inputs give the same mark, however often it is asked for.
  assert.equal(await builtInAdminMark("a-password-of-our-own", "secret-one"), mark);
  assert.notEqual(await builtInAdminMark("a-password-of-our-own!", "secret-one"), mark);
  assert.notEqual(await builtInAdminMark("a-password-of-our-own", "secret-two"), mark);
  assert.notEqual(await builtInAdminMark("a-password-of-our-own", undefined), mark);
  assert.equal(await builtInAdminMark("a-password-of-our-own", "secret-one"), mark);
  // With no session secret there is still a mark (Auth.js itself insists on a secret).
  assert.match(String(await builtInAdminMark("a-password-of-our-own", undefined)), /^[0-9a-f]{64}$/);
  // No password, no mark.
  assert.equal(await builtInAdminMark(undefined, "secret-one"), null);
  assert.equal(await builtInAdminMark("", "secret-one"), null);
});

test("which sessions count as the built-in administrator's", async () => {
  const { isBuiltInAdminSession } = await load();
  assert.equal(isBuiltInAdminSession({ signedInWith: "credentials", email: "admin@sciplan.local" }), true);
  assert.equal(isBuiltInAdminSession({ signedInWith: "credentials" }), true);
  // Sessions from older versions say nothing about how they were opened; the
  // built-in administrator's are recognised by its address.
  assert.equal(isBuiltInAdminSession({ email: "admin@sciplan.local" }), true);
  assert.equal(isBuiltInAdminSession({ email: " Admin@SciPlan.local " }), true);
  assert.equal(isBuiltInAdminSession({ signedInWith: null, email: "admin@sciplan.local" }), true);
  assert.equal(isBuiltInAdminSession({ email: "owner@example.org" }), false);
  assert.equal(isBuiltInAdminSession({}), false);
  assert.equal(isBuiltInAdminSession({ email: 42 }), false);
  // Sessions opened through a provider are never the built-in administrator's.
  assert.equal(isBuiltInAdminSession({ signedInWith: "google", email: "admin@sciplan.local" }), false);
  assert.equal(isBuiltInAdminSession({ signedInWith: "microsoft-entra-id", email: "owner@example.org" }), false);
});

test("a built-in administrator's session holds only under the password it was opened with", async () => {
  const { builtInAdminMark, sessionStillHolds } = await load();
  const mark = await builtInAdminMark("a-password-of-our-own", "secret-one");
  const session = { signedInWith: "credentials", email: "admin@sciplan.local", passwordMark: mark };

  assert.equal(await sessionStillHolds(session, "a-password-of-our-own", "secret-one"), true);
  assert.equal(await sessionStillHolds(session, "a-different-password", "secret-one"), false);
  assert.equal(await sessionStillHolds(session, undefined, "secret-one"), false);
  assert.equal(await sessionStillHolds(session, "", "secret-one"), false);
  assert.equal(await sessionStillHolds(session, "a-password-of-our-own", "secret-two"), false);
  // No mark, or something that is not a mark.
  assert.equal(await sessionStillHolds({ ...session, passwordMark: undefined }, "a-password-of-our-own", "secret-one"), false);
  assert.equal(await sessionStillHolds({ ...session, passwordMark: null }, "a-password-of-our-own", "secret-one"), false);
  assert.equal(await sessionStillHolds({ ...session, passwordMark: true }, "a-password-of-our-own", "secret-one"), false);
  // A session from an older version, under the built-in administrator's address.
  assert.equal(await sessionStillHolds({ email: "admin@sciplan.local" }, "a-password-of-our-own", "secret-one"), false);

  // Everyone else's sessions hold whatever the password is.
  for (const pw of [undefined, "", "a-password-of-our-own"]) {
    assert.equal(await sessionStillHolds({ signedInWith: "google", email: "owner@example.org" }, pw, "secret-one"), true);
    assert.equal(await sessionStillHolds({ email: "owner@example.org" }, pw, "secret-one"), true);
    assert.equal(await sessionStillHolds({}, pw, "secret-one"), true);
  }
});
