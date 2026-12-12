import type { NextAuthConfig } from "next-auth";
import {
  builtInAdminMark,
  isAdminEmail,
  mayUseAddress,
  sessionStillHolds,
  vouchedEmail,
} from "@/lib/admin";

// Edge-safe Auth.js configuration shared between the middleware and the full
// server config. It must NOT import Prisma or any Node-only modules, because
// the middleware runs on the edge runtime.
export const authConfig = {
  session: { strategy: "jwt" },
  // Sign-in problems come back to the sign-in page, which explains them.
  pages: { signIn: "/signin", error: "/signin" },
  // Providers are added in the Node-only `auth.ts`. The middleware only needs
  // to verify the JWT, which requires no providers.
  providers: [],
  callbacks: {
    // Gate the whole site behind sign-in. Public paths are allowed through.
    authorized({ auth, request }) {
      const { pathname } = request.nextUrl;
      const isPublic =
        pathname === "/signin" ||
        pathname.startsWith("/api/auth") ||
        pathname.startsWith("/_next") ||
        pathname === "/favicon.ico" ||
        pathname === "/qr-sciplan.svg";
      if (isPublic) return true;
      return !!auth?.user;
    },
    // Runs on every Google or Microsoft sign-in, before the account is found
    // or created. Refusing here sends the visitor back to the sign-in page.
    signIn({ user, account, profile }) {
      return mayUseAddress([user?.email, profile?.email], account, profile);
    },
    // Persist identity, role, and blocked state into the JWT.
    //
    // The role comes from the database when the user signs in. On top of that,
    // an address listed in ADMIN_EMAILS is an administrator, but only when the
    // provider vouched at sign-in that the address belongs to this person
    // (see `vouchedEmail`). Reporting an address is not enough: some providers
    // let an account claim any address it likes. The check needs no database
    // round-trip, so it also works in the middleware.
    //
    // Returning null ends the session: Auth.js clears the cookie and treats the
    // visitor as signed out.
    async jwt({ token, user, account, profile }) {
      if (user) {
        token.role = (user as { role?: string }).role ?? "USER";
        token.blocked = (user as { blocked?: boolean }).blocked ?? false;
        if (user.email) token.email = user.email;
        const vouched = vouchedEmail(account, profile);
        token.emailVouched =
          vouched !== null &&
          vouched === (token.email as string | undefined)?.toLowerCase();
        // How the session was opened and, for the built-in administrator,
        // with which password.
        token.signedInWith = account?.provider;
        delete token.passwordMark;
        if (account?.provider === "credentials") {
          token.passwordMark = (await builtInAdminMark()) ?? undefined;
        }
      }
      // A built-in administrator's session ends when ADMIN_PASSWORD changes.
      if (!(await sessionStillHolds(token))) return null;
      if (
        token.emailVouched &&
        isAdminEmail(token.email as string | undefined)
      ) {
        token.role = "ADMIN";
      }
      return token;
    },
    session({ session, token }) {
      if (session.user) {
        session.user.id = (token.sub as string) ?? session.user.id;
        session.user.role = (token.role as "USER" | "ADMIN") ?? "USER";
        session.user.blocked = (token.blocked as boolean) ?? false;
      }
      return session;
    },
  },
} satisfies NextAuthConfig;
