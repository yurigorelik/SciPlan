import Link from "next/link";
import Wizard from "@/components/Wizard";
import { prisma } from "@/lib/prisma";
import { auth } from "@/auth";
import { settledPlanData } from "@/lib/planStore";
import type { PlanData } from "@/lib/steps";

export const dynamic = "force-dynamic";

export default async function PlanPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await auth();
  const user = session!.user; // middleware guarantees sign-in

  let plan:
    | { id: string; title: string; data: unknown; userId: string; updatedAt: Date }
    | null = null;
  try {
    plan = await prisma.plan.findUnique({ where: { id } });
  } catch {
    // Database not configured — fall through to the error message below.
  }

  const isOwner = plan?.userId === user.id;
  const isAdmin = user.role === "ADMIN";

  if (!plan || (!isOwner && !isAdmin)) {
    return (
      <div className="card p-10 text-center">
        <h1 className="font-display text-xl font-semibold text-slate-900">
          Plan not available
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          This plan doesn&apos;t exist, or you don&apos;t have access to it.
        </p>
        <Link href="/" className="btn btn-primary mt-5">
          Back to my plans
        </Link>
      </div>
    );
  }

  // A review or protocol left "processing" by a server restart is shown as
  // failed, with a way to start it again.
  const data: PlanData = { ...(await settledPlanData(plan)), title: plan.title };

  // Read-only when: a blocked user views their own plan, or an admin views
  // someone else's plan.
  const readOnly = (isOwner && user.blocked) || (!isOwner && isAdmin);
  const readOnlyReason =
    !isOwner && isAdmin
      ? "Admin view — this plan belongs to another user and is read-only."
      : user.blocked
        ? "Your account is restricted: you can view this plan but cannot edit it."
        : undefined;

  return (
    <Wizard
      initialData={data}
      initialId={plan.id}
      readOnly={readOnly}
      readOnlyReason={readOnlyReason}
    />
  );
}
