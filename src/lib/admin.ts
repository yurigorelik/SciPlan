// Who is an administrator.
//
// There are two ways in, and neither has a built-in default:
//   1. Sign in with Google or Microsoft using an address listed in
//      ADMIN_EMAILS, when the provider vouches that the address is yours.
//   2. Sign in as the built-in administrator (ADMIN_USERNAME + ADMIN_PASSWORD).
//      That account exists only while ADMIN_PASSWORD is set; see
//      `adminPassword.ts`.
//
// This file is imported by the middleware, which runs on the edge runtime, so
// it must stay free of Node-only modules (the hashing below uses Web Crypto,
// which both runtimes have).

/** Split a comma-separated list of addresses into trimmed, lower-case entries. */
export function parseAdminEmails(raw: string | null | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

// Addresses granted the ADMIN role when they sign in. Empty unless configured.
export const ADMIN_EMAILS = parseAdminEmails(process.env.ADMIN_EMAILS);

export function isAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  return ADMIN_EMAILS.includes(email.toLowerCase());
}

// The built-in administrator's username.
export const ADMIN_USERNAME = process.env.ADMIN_USERNAME || "admin";
// The address the built-in administrator is stored under. It is an internal
// label, not a mailbox: keep it an address nobody signs in with.
export const ADMIN_EMAIL = process.env.ADMIN_EMAIL || "admin@sciplan.local";

// Microsoft sign-in endpoints that accept accounts from any directory. A
// directory's owner decides what address its accounts report, so on these
// endpoints the address alone proves nothing about who is signing in.
const OPEN_MICROSOFT_TENANTS = new Set(["common", "organizations", "consumers"]);

/** Whether Microsoft sign-in is limited to one directory, named by its tenant ID. */
export function microsoftLimitedToOneDirectory(
  tenant: string | undefined = process.env.AUTH_MICROSOFT_TENANT,
): boolean {
  const name = (tenant ?? "").trim().toLowerCase();
  return name !== "" && !OPEN_MICROSOFT_TENANTS.has(name);
}

function isTrue(claim: unknown): boolean {
  return claim === true || claim === "true" || claim === 1 || claim === "1";
}

/**
 * The address a sign-in provider vouches for, in lower case, or null when it
 * vouches for none.
 *
 * Roles are granted by address only on this evidence:
 *   - Google, when it reports the address as verified.
 *   - Microsoft, when sign-in is limited to one named directory
 *     (AUTH_MICROSOFT_TENANT is that directory's tenant ID), or when the token
 *     carries Microsoft's own "email domain owner verified" claim.
 * The built-in administrator signs in with a password, not an address, so it
 * is never vouched for here.
 */
export function vouchedEmail(
  account: { provider?: string; type?: string } | null | undefined,
  profile: Record<string, unknown> | null | undefined,
  microsoftTenant: string | undefined = process.env.AUTH_MICROSOFT_TENANT,
): string | null {
  if (!account || !profile) return null;
  const email =
    typeof profile.email === "string" ? profile.email.trim().toLowerCase() : "";
  if (!email) return null;

  if (account.provider === "google") {
    return isTrue(profile.email_verified) ? email : null;
  }
  if (account.provider === "microsoft-entra-id") {
    return microsoftLimitedToOneDirectory(microsoftTenant) ||
      isTrue(profile.xms_edov)
      ? email
      : null;
  }
  return null;
}

/** Whether this sign-in proves ownership of `email` and that address is an administrator's. */
export function isVouchedAdmin(
  email: string | null | undefined,
  account: { provider?: string; type?: string } | null | undefined,
  profile: Record<string, unknown> | null | undefined,
): boolean {
  if (!email) return false;
  const vouched = vouchedEmail(account, profile);
  return vouched !== null && vouched === email.toLowerCase() && isAdminEmail(vouched);
}

/**
 * Whether a Google or Microsoft sign-in may proceed.
 *
 * The built-in administrator's address is reserved. Without this, someone
 * whose provider let them claim that address could create the account under
 * it first and be promoted the next time the administrator signs in.
 */
export function mayUseAddress(
  emails: (string | null | undefined)[],
  account: { provider?: string; type?: string } | null | undefined,
  profile: Record<string, unknown> | null | undefined,
): boolean {
  if (!account || account.type === "credentials") return true;
  const reserved = ADMIN_EMAIL.trim().toLowerCase();
  const claimsReserved = emails.some(
    (e) => typeof e === "string" && e.trim().toLowerCase() === reserved,
  );
  if (!claimsReserved) return true;
  return vouchedEmail(account, profile) === reserved;
}

// ── Sessions of the built-in administrator ───────────────────────────────────
// A session opened with the built-in administrator's password lasts only as
// long as that password does. Each one carries a mark made from the password
// it was opened with; once ADMIN_PASSWORD is changed or removed the mark no
// longer matches and the session ends. Sessions opened before marks existed
// carry none, so they end as well. That is what signs out anyone who got in
// with the example password older versions were published with.

/** What a session token records about how it was opened. */
export interface SessionOrigin {
  /** The provider the session was opened with; absent on sessions from older versions. */
  signedInWith?: unknown;
  /** For the built-in administrator: the mark of the password used. */
  passwordMark?: unknown;
  email?: unknown;
}

const encoder = new TextEncoder();
let lastMark: { password: string; secret: string; mark: string } | undefined;

/**
 * The mark of the current ADMIN_PASSWORD, or null when there is none. It is an
 * HMAC keyed with the session secret, so a session token never holds a bare
 * digest of the password.
 */
export async function builtInAdminMark(
  password: string | undefined = process.env.ADMIN_PASSWORD,
  secret: string | undefined = process.env.AUTH_SECRET ??
    process.env.NEXTAUTH_SECRET,
): Promise<string | null> {
  if (!password) return null;
  const keyText = secret ?? "";
  if (lastMark?.password === password && lastMark.secret === keyText) {
    return lastMark.mark;
  }
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(`sciplan built-in administrator session:${keyText}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, encoder.encode(password)),
  );
  const mark = Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
  lastMark = { password, secret: keyText, mark };
  return mark;
}

/** Whether a session was opened as the built-in administrator. */
export function isBuiltInAdminSession(token: SessionOrigin): boolean {
  if (token.signedInWith === "credentials") return true;
  // Sessions from before `signedInWith` was recorded: the built-in
  // administrator's are the ones under its address.
  return (
    typeof token.signedInWith !== "string" &&
    typeof token.email === "string" &&
    token.email.trim().toLowerCase() === ADMIN_EMAIL.trim().toLowerCase()
  );
}

/**
 * Whether a session should still be honoured. Always true for sessions opened
 * with Google or Microsoft; for the built-in administrator, true only while
 * ADMIN_PASSWORD is the password the session was opened with.
 */
export async function sessionStillHolds(
  token: SessionOrigin,
  password: string | undefined = process.env.ADMIN_PASSWORD,
  secret: string | undefined = process.env.AUTH_SECRET ??
    process.env.NEXTAUTH_SECRET,
): Promise<boolean> {
  if (!isBuiltInAdminSession(token)) return true;
  const mark = await builtInAdminMark(password, secret);
  return mark !== null && token.passwordMark === mark;
}
