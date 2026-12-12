import { redirect } from "next/navigation";
import { AuthError } from "next-auth";
import { adminLogin, auth, signIn, oauthEnabled } from "@/auth";
import { MIN_ADMIN_PASSWORD_LENGTH } from "@/lib/adminPassword";
import { waitPhrase } from "@/lib/limits";

export const dynamic = "force-dynamic";

async function googleSignIn() {
  "use server";
  await signIn("google", { redirectTo: "/plan" });
}

async function microsoftSignIn() {
  "use server";
  await signIn("microsoft-entra-id", { redirectTo: "/plan" });
}

async function credentialsSignIn(formData: FormData) {
  "use server";
  try {
    await signIn("credentials", {
      username: formData.get("username"),
      password: formData.get("password"),
      redirectTo: "/plan",
    });
  } catch (error) {
    if (error instanceof AuthError) {
      // Same address Auth.js itself sends people to when a sign-in fails, so
      // the page below explains every kind of failure in one place.
      const params = new URLSearchParams({ error: error.type });
      const { code, retryAfterSeconds } = error as AuthError & {
        code?: string;
        retryAfterSeconds?: number;
      };
      if (typeof code === "string") params.set("code", code);
      if (typeof retryAfterSeconds === "number") {
        params.set("wait", String(Math.ceil(retryAfterSeconds)));
      }
      redirect(`/signin?${params}`);
    }
    throw error;
  }
}

/** What went wrong with the last sign-in attempt, in words for the person signing in. */
function signInProblem(
  error?: string,
  code?: string,
  wait?: string,
): string | null {
  if (!error) return null;
  switch (error) {
    case "CredentialsSignin": {
      if (code !== "too_many_attempts") return "Incorrect username or password.";
      const seconds = Number(wait);
      const when =
        Number.isFinite(seconds) && seconds > 0
          ? waitPhrase(Math.min(seconds, 3600))
          : "in 15 minutes";
      return `Too many sign-in attempts. Try again ${when}.`;
    }
    case "OAuthAccountNotLinked":
      return "That email address already has a SciPlan account that signs in a different way. Sign in the way you did the first time.";
    case "AccessDenied":
      return "That account cannot be used to sign in to SciPlan.";
    default:
      return "Sign-in did not work. Try again, and if it keeps happening tell whoever runs this site.";
  }
}

// What ADMIN_PASSWORD has to be before the username sign-in is offered.
const PASSWORD_RULE = `at least ${MIN_ADMIN_PASSWORD_LENGTH} characters, and not the example password SciPlan used to be published with`;

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; code?: string; wait?: string }>;
}) {
  const session = await auth();
  if (session?.user) redirect("/plan");
  const { error, code, wait } = await searchParams;
  const problem = signInProblem(error, code, wait);
  const anyOAuth = oauthEnabled.google || oauthEnabled.microsoft;
  // A password is set but not accepted: say so, or whoever set it is left
  // wondering where the username form went.
  const passwordRejected = !adminLogin.enabled && adminLogin.reason !== "unset";

  return (
    <div className="mx-auto max-w-md py-8">
      <div className="card p-8 shadow-lg">
        <span className="relative mb-5 grid h-10 w-10 place-items-center bg-brand-700 font-display text-lg font-semibold text-white">
          S
          <span
            aria-hidden
            className="absolute -bottom-0.5 -right-0.5 h-3 w-3 bg-citron-300"
          />
        </span>
        <p className="eyebrow">Sign in</p>
        <h1 className="mt-1 font-display text-3xl font-semibold text-slate-900">
          Plan your study.
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">
          Seven sections from research question to analysis plan, a
          sample-size and feasibility check for your study design, a final AI
          review, and a full protocol document. SciPlan is available to
          signed-in users only.
        </p>

        {problem && (
          <p
            role="alert"
            className="mt-6 border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700"
          >
            {problem}
          </p>
        )}

        {!anyOAuth && !adminLogin.enabled && (
          <div
            role="status"
            className="mt-6 border border-amber-300 bg-amber-50 px-3 py-2 text-sm leading-relaxed text-amber-900"
          >
            <p className="font-semibold">
              Sign-in has not been set up on this site yet.
            </p>
            <p className="mt-1">
              If you run it: set <code>ADMIN_PASSWORD</code> ({PASSWORD_RULE}
              ), or configure Google or Microsoft sign-in, then redeploy.
            </p>
          </div>
        )}

        {anyOAuth && (
          <div className="mt-6 space-y-3">
            {oauthEnabled.google && (
              <form action={googleSignIn}>
                <button
                  type="submit"
                  className="btn btn-secondary w-full py-2.5"
                >
                  <GoogleIcon />
                  Continue with Google
                </button>
              </form>
            )}
            {oauthEnabled.microsoft && (
              <form action={microsoftSignIn}>
                <button
                  type="submit"
                  className="btn btn-secondary w-full py-2.5"
                >
                  <MicrosoftIcon />
                  Continue with Microsoft
                </button>
              </form>
            )}
          </div>
        )}

        {anyOAuth && adminLogin.enabled && (
          <div className="my-6 flex items-center gap-3 font-mono text-[10px] uppercase tracking-label text-slate-400">
            <span className="h-px flex-1 bg-slate-300" />
            or use a username
            <span className="h-px flex-1 bg-slate-300" />
          </div>
        )}

        {/* The built-in administrator. Offered only while ADMIN_PASSWORD is set. */}
        {adminLogin.enabled && (
          <form action={credentialsSignIn} className="mt-6 space-y-3">
            <label className="block">
              <span className="eyebrow">Username</span>
              <input
                name="username"
                type="text"
                autoComplete="username"
                required
                className="field mt-1"
              />
            </label>
            <label className="block">
              <span className="eyebrow">Password</span>
              <input
                name="password"
                type="password"
                autoComplete="current-password"
                required
                className="field mt-1"
              />
            </label>
            <button type="submit" className="btn btn-primary w-full py-2.5">
              Sign in
            </button>
          </form>
        )}

        {anyOAuth && passwordRejected && (
          <p className="mt-6 text-xs leading-relaxed text-slate-500">
            Signing in with a username is switched off until{" "}
            <code>ADMIN_PASSWORD</code> is {PASSWORD_RULE}.
          </p>
        )}
      </div>
      <p className="mt-4 text-center text-xs leading-relaxed text-slate-500">
        By signing in you agree that SciPlan is an educational aid, not a
        substitute for a supervisor, statistician, or ethics board.
      </p>
    </div>
  );
}

function GoogleIcon() {
  return (
    <svg className="h-5 w-5" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.76h3.56c2.08-1.92 3.28-4.74 3.28-8.09Z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.56-2.76c-.98.66-2.23 1.06-3.72 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23Z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.11a6.6 6.6 0 0 1 0-4.22V7.05H2.18a11 11 0 0 0 0 9.9l3.66-2.84Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 1.46 14.97.5 12 .5A11 11 0 0 0 2.18 7.05l3.66 2.84C6.71 6.68 9.14 4.75 12 4.75Z"
      />
    </svg>
  );
}

function MicrosoftIcon() {
  return (
    <svg className="h-5 w-5" viewBox="0 0 23 23" aria-hidden="true">
      <path fill="#F25022" d="M1 1h10v10H1z" />
      <path fill="#7FBA00" d="M12 1h10v10H12z" />
      <path fill="#00A4EF" d="M1 12h10v10H1z" />
      <path fill="#FFB900" d="M12 12h10v10H12z" />
    </svg>
  );
}
