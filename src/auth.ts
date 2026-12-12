import NextAuth, { CredentialsSignin } from "next-auth";
import { PrismaAdapter } from "@auth/prisma-adapter";
import Google from "next-auth/providers/google";
import MicrosoftEntraID from "next-auth/providers/microsoft-entra-id";
import Credentials from "next-auth/providers/credentials";
import { prisma } from "@/lib/prisma";
import { authConfig } from "@/auth.config";
import {
  ADMIN_EMAIL,
  ADMIN_EMAILS,
  ADMIN_USERNAME,
  isVouchedAdmin,
  microsoftLimitedToOneDirectory,
} from "@/lib/admin";
import {
  adminPasswordProblem,
  adminPasswordState,
  checkAdminCredentials,
} from "@/lib/adminPassword";
import {
  clientAddress,
  signInFailuresByAddress,
  signInFailuresOverall,
} from "@/lib/limits";

// Which sign-in methods are switched on. Each one needs its own settings:
// Google and Microsoft their client credentials, the built-in administrator an
// acceptable ADMIN_PASSWORD. Nothing is on by default.
export const oauthEnabled = {
  google: !!(process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET),
  microsoft: !!(
    process.env.AUTH_MICROSOFT_ID && process.env.AUTH_MICROSOFT_SECRET
  ),
};

/** Whether the built-in administrator can sign in, and if not, why. */
export const adminLogin = adminPasswordState();

/**
 * Raised instead of checking the password once there have been too many wrong
 * guesses. The sign-in page reads `code` and says how long to wait.
 */
export class TooManySignInAttempts extends CredentialsSignin {
  code = "too_many_attempts";
  constructor(readonly retryAfterSeconds: number) {
    super();
  }
}

const providers = [];

// Accounts are never joined just because two providers report the same
// address (Auth.js calls that `allowDangerousEmailAccountLinking`, and it is
// off). A provider that lets an account claim an address it does not own would
// otherwise hand that account someone else's plans. The cost is that each
// person keeps signing in the way they first did; the sign-in page says so
// when someone tries the other way.
if (oauthEnabled.google) {
  providers.push(
    Google({
      clientId: process.env.AUTH_GOOGLE_ID,
      clientSecret: process.env.AUTH_GOOGLE_SECRET,
    }),
  );
}

if (oauthEnabled.microsoft) {
  providers.push(
    MicrosoftEntraID({
      clientId: process.env.AUTH_MICROSOFT_ID,
      clientSecret: process.env.AUTH_MICROSOFT_SECRET,
      issuer: process.env.AUTH_MICROSOFT_TENANT
        ? `https://login.microsoftonline.com/${process.env.AUTH_MICROSOFT_TENANT}/v2.0`
        : undefined,
    }),
  );
}

// The built-in administrator (username + password). It is registered only
// while ADMIN_PASSWORD holds an acceptable value: there is no default password,
// so with none set this way of signing in does not exist at all.
if (adminLogin.enabled) {
  providers.push(
    Credentials({
      name: "Administrator",
      credentials: {
        username: { label: "Username", type: "text" },
        password: { label: "Password", type: "password" },
      },
      async authorize(creds, request) {
        // Stop before looking at the password once there have been too many
        // wrong guesses, from this address or altogether.
        const address = clientAddress(request.headers);
        const wait = Math.max(
          signInFailuresByAddress.check(address).retryAfterSeconds,
          signInFailuresOverall.check("all").retryAfterSeconds,
        );
        if (wait > 0) throw new TooManySignInAttempts(wait);

        const username = String(creds?.username ?? "");
        const password = String(creds?.password ?? "");
        const accepted =
          username.length <= 256 &&
          password.length <= 1024 &&
          checkAdminCredentials(username, password, ADMIN_USERNAME);
        if (!accepted) {
          signInFailuresByAddress.hit(address);
          signInFailuresOverall.hit("all");
          return null;
        }
        signInFailuresByAddress.reset(address);

        // Ensure the admin User row exists, then return it.
        const user = await prisma.user.upsert({
          where: { email: ADMIN_EMAIL },
          update: { role: "ADMIN", blocked: false },
          create: {
            email: ADMIN_EMAIL,
            name: "Administrator",
            role: "ADMIN",
          },
        });
        return {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          blocked: user.blocked,
        };
      },
    }),
  );
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  // Trust the deployment host (e.g. Railway) for callback URL detection.
  trustHost: true,
  adapter: PrismaAdapter(prisma),
  providers,
  events: {
    // Store the administrator role for an address in ADMIN_EMAILS, once the
    // provider has vouched that the address belongs to whoever signed in.
    async signIn({ user, account, profile }) {
      const email = user.email;
      if (email && isVouchedAdmin(email, account, profile)) {
        await prisma.user
          .update({ where: { email }, data: { role: "ADMIN" } })
          .catch(() => {});
      }
    },
  },
});

// Say once, in the server log, when the settings leave something switched off
// that whoever runs the site probably expects to be on.
const announced = globalThis as { __sciplanAuthNotes?: boolean };
if (!announced.__sciplanAuthNotes) {
  announced.__sciplanAuthNotes = true;
  const anyOAuth = oauthEnabled.google || oauthEnabled.microsoft;
  const problem = adminPasswordProblem(adminLogin);
  // With Google or Microsoft set up, having no ADMIN_PASSWORD is a normal
  // choice and not worth a warning; a password that was set and refused is.
  const passwordRefused = !adminLogin.enabled && adminLogin.reason !== "unset";
  if (problem && (!anyOAuth || passwordRefused)) {
    console.warn(
      `[sciplan] ${problem}${anyOAuth ? "" : " No other sign-in method is configured, so nobody can sign in."}`,
    );
  }
  if (
    oauthEnabled.microsoft &&
    ADMIN_EMAILS.length > 0 &&
    !microsoftLimitedToOneDirectory()
  ) {
    console.warn(
      "[sciplan] Microsoft sign-in accepts accounts from any directory (AUTH_MICROSOFT_TENANT is not one specific tenant). " +
        "Addresses in ADMIN_EMAILS therefore become administrators only when they sign in with Google, " +
        "or when Microsoft marks the address as verified.",
    );
  }
}
