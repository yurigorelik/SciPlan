// The sign-in callbacks in `auth.config.ts`: who ends up an administrator, and
// which sign-ins are turned away. They are called here the way Auth.js calls
// them, with the argument shapes Google and Microsoft produce.

import assert from "node:assert/strict";
import { test } from "node:test";

const FIRST_PASSWORD = "a-password-for-these-tests";
process.env.ADMIN_EMAILS = "owner@example.org";
process.env.ADMIN_PASSWORD = FIRST_PASSWORD;
process.env.AUTH_SECRET = "a-session-secret-for-these-tests";
delete process.env.ADMIN_EMAIL;
delete process.env.AUTH_MICROSOFT_TENANT;

type Args = Record<string, unknown>;
type Token = Record<string, unknown>;

async function callbacks() {
  const { authConfig } = await import("../auth.config");
  const { jwt, signIn } = authConfig.callbacks;
  /** The token after the callback, or null when the callback ended the session. */
  const outcome = async (args: Args) => (await jwt(args as never)) as Token | null;
  return {
    outcome,
    /** The token after the callback, for a session that is expected to go on. */
    jwt: async (args: Args) => {
      const token = await outcome(args);
      assert.ok(token, "the session was ended");
      return token;
    },
    signIn: (args: Args) => signIn(args as never) as boolean,
  };
}

const google = { provider: "google", type: "oidc", providerAccountId: "g-1" };
const microsoft = { provider: "microsoft-entra-id", type: "oidc", providerAccountId: "m-1" };
const password = { provider: "credentials", type: "credentials", providerAccountId: "u-1" };

/** The token Auth.js hands to `jwt` at sign-in, before the callback adds to it. */
const fresh = (email: string): Token => ({ name: "Someone", email, sub: "u-1" });

test("a listed address signing in with verified Google becomes an administrator", async () => {
  const { jwt } = await callbacks();
  const token = await jwt({
    token: fresh("owner@example.org"),
    user: { id: "u-1", email: "owner@example.org", role: "USER", blocked: false },
    account: google,
    profile: { sub: "g-1", email: "owner@example.org", email_verified: true },
    trigger: "signUp",
  });
  assert.equal(token.role, "ADMIN");
  assert.equal(token.emailVouched, true);
  // Later requests carry no user, account or profile; the role holds.
  assert.equal((await jwt({ token: { ...token } })).role, "ADMIN");
});

test("the same address from a provider that does not vouch for it stays an ordinary user", async () => {
  const { jwt } = await callbacks();
  for (const [account, profile] of [
    [microsoft, { sub: "m-1", email: "owner@example.org" }],
    [microsoft, { sub: "m-1", email: "owner@example.org", email_verified: true }],
    [google, { sub: "g-1", email: "owner@example.org", email_verified: false }],
    [google, { sub: "g-1", email: "owner@example.org" }],
  ] as const) {
    const token = await jwt({
      token: fresh("owner@example.org"),
      user: { id: "u-2", email: "owner@example.org", role: "USER", blocked: false },
      account,
      profile,
      trigger: "signUp",
    });
    assert.equal(token.role, "USER", JSON.stringify(profile));
    assert.equal(token.emailVouched, false);
    assert.equal((await jwt({ token: { ...token } })).role, "USER");
  }
});

test("Microsoft's own verified claim is enough", async () => {
  const { jwt } = await callbacks();
  const token = await jwt({
    token: fresh("owner@example.org"),
    user: { id: "u-3", email: "owner@example.org", role: "USER", blocked: false },
    account: microsoft,
    profile: { sub: "m-1", email: "owner@example.org", xms_edov: true },
    trigger: "signUp",
  });
  assert.equal(token.role, "ADMIN");
});

test("an address that is not listed is never promoted, vouched for or not", async () => {
  const { jwt } = await callbacks();
  const token = await jwt({
    token: fresh("student@example.org"),
    user: { id: "u-4", email: "student@example.org", role: "USER", blocked: true },
    account: google,
    profile: { sub: "g-2", email: "student@example.org", email_verified: true },
    trigger: "signIn",
  });
  assert.equal(token.role, "USER");
  assert.equal(token.blocked, true);
});

test("someone who is already an administrator in the database stays one", async () => {
  const { jwt } = await callbacks();
  // An administrator made before this rule existed, signing in through a
  // provider that does not vouch for the address.
  const viaMicrosoft = await jwt({
    token: fresh("owner@example.org"),
    user: { id: "u-5", email: "owner@example.org", role: "ADMIN", blocked: false },
    account: microsoft,
    profile: { sub: "m-1", email: "owner@example.org" },
    trigger: "signIn",
  });
  assert.equal(viaMicrosoft.role, "ADMIN");

  // The built-in administrator signs in with a password and has no profile.
  const builtIn = await jwt({
    token: fresh("admin@sciplan.local"),
    user: { id: "u-6", email: "admin@sciplan.local", role: "ADMIN", blocked: false },
    account: password,
    trigger: "signIn",
  });
  assert.equal(builtIn.role, "ADMIN");
  assert.equal(builtIn.emailVouched, false);
});

test("a session from before this rule keeps the role it already has", async () => {
  const { jwt } = await callbacks();
  // Tokens issued earlier carry a role but no `emailVouched`.
  assert.equal((await jwt({ token: { email: "owner@example.org", role: "ADMIN", sub: "u-1" } })).role, "ADMIN");
  assert.equal((await jwt({ token: { email: "student@example.org", role: "USER", sub: "u-4" } })).role, "USER");
  // And the address alone no longer promotes one that was not an administrator.
  assert.equal((await jwt({ token: { email: "owner@example.org", role: "USER", sub: "u-9" } })).role, "USER");
});

test("ordinary sign-ins are let through", async () => {
  const { signIn } = await callbacks();
  assert.equal(
    signIn({
      user: { id: "g-1", email: "student@example.org" },
      account: google,
      profile: { sub: "g-1", email: "student@example.org", email_verified: true },
    }),
    true,
  );
  assert.equal(
    signIn({
      user: { id: "m-1", email: "student@example.org" },
      account: microsoft,
      profile: { sub: "m-1", email: "student@example.org" },
    }),
    true,
  );
  // A provider that reports no address at all.
  assert.equal(signIn({ user: { id: "m-2" }, account: microsoft, profile: { sub: "m-2" } }), true);
  // The built-in administrator.
  assert.equal(
    signIn({
      user: { id: "u-6", email: "admin@sciplan.local", role: "ADMIN" },
      account: password,
      credentials: { username: "admin", password: "…" },
    }),
    true,
  );
});

test("a provider account claiming the built-in administrator's address is turned away", async () => {
  const { signIn } = await callbacks();
  // A new account claiming the address.
  assert.equal(
    signIn({
      user: { id: "m-3", email: "admin@sciplan.local" },
      account: microsoft,
      profile: { sub: "m-3", email: "admin@sciplan.local" },
    }),
    false,
  );
  // An account attached to the built-in administrator by an older version.
  assert.equal(
    signIn({
      user: { id: "u-6", email: "admin@sciplan.local", role: "ADMIN" },
      account: microsoft,
      profile: { sub: "m-3", email: "attacker@example.net" },
    }),
    false,
  );
});

// ── The built-in administrator's session lasts as long as its password ───────

const builtInUser = { id: "u-6", email: "admin@sciplan.local", role: "ADMIN", blocked: false };

/** Run `body` with ADMIN_PASSWORD set to `value` (or removed), then put it back. */
async function withPassword(value: string | undefined, body: () => Promise<void>) {
  const before = process.env.ADMIN_PASSWORD;
  if (value === undefined) delete process.env.ADMIN_PASSWORD;
  else process.env.ADMIN_PASSWORD = value;
  try {
    await body();
  } finally {
    if (before === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = before;
  }
}

test("a built-in administrator's session carries a mark of its password, not the password", async () => {
  const { jwt } = await callbacks();
  const token = await jwt({ token: fresh("admin@sciplan.local"), user: builtInUser, account: password, trigger: "signIn" });
  assert.equal(token.signedInWith, "credentials");
  assert.match(String(token.passwordMark), /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(token).includes(FIRST_PASSWORD));
  // Later requests keep the session and the role while the password stays.
  const later = await jwt({ token: { ...token } });
  assert.equal(later.role, "ADMIN");
  assert.equal(later.passwordMark, token.passwordMark);
});

test("…and ends when ADMIN_PASSWORD is changed or removed", async () => {
  const { jwt, outcome } = await callbacks();
  const token = await jwt({ token: fresh("admin@sciplan.local"), user: builtInUser, account: password, trigger: "signIn" });

  await withPassword("another-password-altogether", async () => {
    assert.equal(await outcome({ token: { ...token } }), null);
  });
  await withPassword(undefined, async () => {
    assert.equal(await outcome({ token: { ...token } }), null);
  });
  await withPassword("", async () => {
    assert.equal(await outcome({ token: { ...token } }), null);
  });
  // Back on the first password, the same session is good again: nothing about
  // it was stored anywhere but in the token.
  assert.equal((await jwt({ token: { ...token } })).role, "ADMIN");

  // A session opened with the new password holds under the new password only.
  await withPassword("another-password-altogether", async () => {
    const second = await jwt({ token: fresh("admin@sciplan.local"), user: builtInUser, account: password, trigger: "signIn" });
    assert.notEqual(second.passwordMark, token.passwordMark);
    assert.equal((await jwt({ token: { ...second } })).role, "ADMIN");
  });
});

test("a built-in administrator's session from an older version, which has no mark, is ended", async () => {
  const { outcome } = await callbacks();
  // What earlier versions put in the token: no record of how the session was opened.
  assert.equal(await outcome({ token: { name: "Administrator", email: "admin@sciplan.local", role: "ADMIN", blocked: false, sub: "u-6" } }), null);
  assert.equal(await outcome({ token: { email: "Admin@SciPlan.local", role: "ADMIN", sub: "u-6" } }), null);
  // The same with the in-between shape that had `emailVouched` but no mark.
  assert.equal(await outcome({ token: { email: "admin@sciplan.local", role: "ADMIN", emailVouched: false, sub: "u-6" } }), null);
});

test("a password session with a missing or wrong mark is ended", async () => {
  const { outcome } = await callbacks();
  const base = { email: "admin@sciplan.local", role: "ADMIN", sub: "u-6", signedInWith: "credentials" };
  assert.equal(await outcome({ token: { ...base } }), null);
  assert.equal(await outcome({ token: { ...base, passwordMark: "" } }), null);
  assert.equal(await outcome({ token: { ...base, passwordMark: "0".repeat(64) } }), null);
  // Whatever address it claims.
  assert.equal(await outcome({ token: { ...base, email: "owner@example.org" } }), null);
});

test("sessions opened with Google or Microsoft do not depend on ADMIN_PASSWORD", async () => {
  const { jwt } = await callbacks();
  const owner = await jwt({
    token: fresh("owner@example.org"),
    user: { id: "u-1", email: "owner@example.org", role: "USER", blocked: false },
    account: google,
    profile: { sub: "g-1", email: "owner@example.org", email_verified: true },
    trigger: "signIn",
  });
  assert.equal(owner.signedInWith, "google");
  assert.equal(owner.passwordMark, undefined);
  const student = await jwt({
    token: fresh("student@example.org"),
    user: { id: "u-4", email: "student@example.org", role: "USER", blocked: false },
    account: microsoft,
    profile: { sub: "m-1", email: "student@example.org" },
    trigger: "signIn",
  });
  assert.equal(student.signedInWith, "microsoft-entra-id");

  for (const value of [undefined, "", "another-password-altogether"]) {
    await withPassword(value, async () => {
      assert.equal((await jwt({ token: { ...owner } })).role, "ADMIN");
      assert.equal((await jwt({ token: { ...student } })).role, "USER");
      // Sessions from older versions, under any other address, go on as well.
      assert.equal((await jwt({ token: { email: "owner@example.org", role: "ADMIN", sub: "u-1" } })).role, "ADMIN");
    });
  }
});

test("a Google session under the built-in administrator's address is not taken for a password session", async () => {
  const { jwt } = await callbacks();
  // Allowed only when Google vouches for that very address (see the sign-in test above).
  const token = await jwt({
    token: fresh("admin@sciplan.local"),
    user: { id: "u-6", email: "admin@sciplan.local", role: "ADMIN", blocked: false },
    account: google,
    profile: { sub: "g-9", email: "admin@sciplan.local", email_verified: true },
    trigger: "signIn",
  });
  assert.equal(token.signedInWith, "google");
  await withPassword(undefined, async () => {
    assert.equal((await jwt({ token: { ...token } })).role, "ADMIN");
  });
});

test("signing in again replaces what the token said about the earlier sign-in", async () => {
  const { jwt } = await callbacks();
  // Auth.js starts each sign-in from a new token, but the callback must not
  // rely on that: a mark left over from a password session is dropped.
  const token = await jwt({
    token: { ...fresh("student@example.org"), signedInWith: "credentials", passwordMark: "0".repeat(64) },
    user: { id: "u-4", email: "student@example.org", role: "USER", blocked: false },
    account: google,
    profile: { sub: "g-2", email: "student@example.org", email_verified: true },
    trigger: "signIn",
  });
  assert.equal(token.signedInWith, "google");
  assert.equal(token.passwordMark, undefined);
  assert.equal(token.role, "USER");
});
