import type { DefaultSession } from "next-auth";

declare module "next-auth" {
  interface User {
    role?: "USER" | "ADMIN";
    blocked?: boolean;
  }

  interface Session {
    user: {
      id: string;
      role: "USER" | "ADMIN";
      blocked: boolean;
    } & DefaultSession["user"];
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    role?: "USER" | "ADMIN";
    blocked?: boolean;
    /** The provider vouched, at sign-in, that the address belongs to this user. */
    emailVouched?: boolean;
    /** The provider the session was opened with, for example "google" or "credentials". */
    signedInWith?: string;
    /** For the built-in administrator: the mark of the password the session was opened with. */
    passwordMark?: string;
  }
}
