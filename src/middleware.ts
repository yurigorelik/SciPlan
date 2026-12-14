import NextAuth from "next-auth";
import { authConfig } from "@/auth.config";

// Edge middleware: uses only the edge-safe config (no Prisma). Exporting the
// `auth` handler directly makes NextAuth apply the `authorized` callback to
// every matched route and redirect unauthenticated users to the sign-in page.
export default NextAuth(authConfig).auth;

export const config = {
  // Run on everything except Next internals and static assets, and the upload
  // of a paper to read. A request this middleware sees has its body held in
  // memory, up to a limit, before anyone is known to have signed in; a paper
  // can be larger than that limit. The upload's route checks sign-in itself,
  // before it reads anything, and bounds the upload on its own.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|api/ai/import|.*\\.svg).*)"],
};
