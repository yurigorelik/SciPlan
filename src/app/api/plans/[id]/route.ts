import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auth } from "@/auth";
import { applyClientSave, settledPlanData, updatePlanData } from "@/lib/planStore";

export const runtime = "nodejs";

// Load a plan by id. Owners and admins only.
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }
  const { id } = await params;
  try {
    const plan = await prisma.plan.findUnique({ where: { id } });
    if (!plan) return NextResponse.json({ error: "Not found." }, { status: 404 });
    if (plan.userId !== session.user.id && session.user.role !== "ADMIN") {
      return NextResponse.json({ error: "Forbidden." }, { status: 403 });
    }
    // Jobs left "processing" by a restart are reported as failed, so the page
    // polling this endpoint never waits forever.
    return NextResponse.json({ ...plan, data: await settledPlanData(plan) });
  } catch {
    return NextResponse.json(
      { error: "Could not load plan. Is the database configured?" },
      { status: 500 },
    );
  }
}

// Update an existing plan. Owner only, and not while blocked.
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }
  const { id } = await params;

  const existing = await prisma.plan
    .findUnique({ where: { id } })
    .catch(() => null);
  if (!existing) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }
  if (existing.userId !== session.user.id) {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }

  const dbUser = await prisma.user
    .findUnique({ where: { id: session.user.id } })
    .catch(() => null);
  if (dbUser?.blocked) {
    return NextResponse.json(
      { error: "Your account is restricted to viewing existing plans." },
      { status: 403 },
    );
  }

  let body: { title?: string; data?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  try {
    // The AI's output and the state of its background jobs belong to the
    // server: a save from the browser keeps them exactly as stored, so an
    // autosave can never undo a review that finished a moment earlier.
    const title = typeof body.title === "string" && body.title ? body.title.slice(0, 200) : undefined;
    const plan = await updatePlanData(
      id,
      (current) => (body.data !== undefined ? applyClientSave(current, body.data) : current),
      title,
    );
    if (!plan) return NextResponse.json({ error: "Not found." }, { status: 404 });
    return NextResponse.json({ id: plan.id, updatedAt: plan.updatedAt });
  } catch {
    return NextResponse.json(
      { error: "Could not update plan." },
      { status: 500 },
    );
  }
}

// Delete a plan. Owner or admin.
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }
  const { id } = await params;
  const existing = await prisma.plan
    .findUnique({ where: { id } })
    .catch(() => null);
  if (!existing) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }
  if (existing.userId !== session.user.id && session.user.role !== "ADMIN") {
    return NextResponse.json({ error: "Forbidden." }, { status: 403 });
  }
  // Blocked owners are view-only; admins may still delete.
  if (existing.userId === session.user.id && session.user.role !== "ADMIN") {
    const dbUser = await prisma.user
      .findUnique({ where: { id: session.user.id } })
      .catch(() => null);
    if (dbUser?.blocked) {
      return NextResponse.json(
        { error: "Your account is restricted to viewing existing plans." },
        { status: 403 },
      );
    }
  }
  try {
    await prisma.plan.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Could not delete plan." }, { status: 500 });
  }
}
