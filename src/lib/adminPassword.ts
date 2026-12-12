// The built-in administrator's password. Node-only (uses node:crypto), so it
// must not be imported by anything the edge middleware loads.
//
// There is no default password. The built-in administrator exists only while
// ADMIN_PASSWORD holds an acceptable value; otherwise that sign-in is switched
// off entirely and administrators sign in with Google or Microsoft.

import { createHash, timingSafeEqual } from "node:crypto";

/** Shortest ADMIN_PASSWORD that switches the built-in administrator on. */
export const MIN_ADMIN_PASSWORD_LENGTH = 12;

// Passwords that are never accepted because they have been published, as
// SHA-256 digests in hex. The one entry is the example password that earlier
// versions of this repository shipped as a default. Only its digest is kept
// here, so the password itself is not printed again.
export const REFUSED_PASSWORD_DIGESTS: readonly string[] = [
  "7ec82be0972728de00387c9f3ab53071cfca3a5ed90434e9129bdb1699d9aa2a",
];

export type AdminPasswordState =
  | { enabled: true }
  | { enabled: false; reason: "unset" | "tooShort" | "published" };

function sha256(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/**
 * Whether `ADMIN_PASSWORD` switches the built-in administrator on, and if not,
 * why. `refused` lists the SHA-256 digests (in hex) of passwords that are never
 * accepted because they have been published.
 */
export function adminPasswordState(
  raw: string | undefined = process.env.ADMIN_PASSWORD,
  refused: readonly string[] = REFUSED_PASSWORD_DIGESTS,
): AdminPasswordState {
  if (!raw) return { enabled: false, reason: "unset" };
  if (raw.length < MIN_ADMIN_PASSWORD_LENGTH) {
    return { enabled: false, reason: "tooShort" };
  }
  if (refused.includes(sha256(raw).toString("hex"))) {
    return { enabled: false, reason: "published" };
  }
  return { enabled: true };
}

/** What to tell whoever runs the site when the built-in administrator is off. */
export function adminPasswordProblem(state: AdminPasswordState): string | null {
  if (state.enabled) return null;
  switch (state.reason) {
    case "unset":
      return "ADMIN_PASSWORD is not set, so the built-in administrator sign-in is switched off.";
    case "tooShort":
      return `ADMIN_PASSWORD is shorter than ${MIN_ADMIN_PASSWORD_LENGTH} characters, so the built-in administrator sign-in is switched off. Set a longer one.`;
    case "published":
      return "ADMIN_PASSWORD is the example password that used to be published with SciPlan, so the built-in administrator sign-in is switched off. Set a password of your own.";
  }
}

/**
 * Compare two strings without the time taken depending on where they differ.
 * Both are hashed first so the buffers compared are always the same length;
 * the hash is there for that, not to protect a stored password.
 */
export function sameSecret(a: string, b: string): boolean {
  return timingSafeEqual(sha256(a), sha256(b));
}

/**
 * Check a username and password against the built-in administrator's.
 * Always false while the built-in administrator is switched off.
 */
export function checkAdminCredentials(
  username: string,
  password: string,
  expectedUsername: string,
  expectedPassword: string | undefined = process.env.ADMIN_PASSWORD,
): boolean {
  if (!adminPasswordState(expectedPassword).enabled) return false;
  // Both comparisons always run, so a wrong username takes as long as a wrong password.
  const usernameOk = sameSecret(username, expectedUsername);
  const passwordOk = sameSecret(password, expectedPassword ?? "");
  return usernameOk && passwordOk;
}
