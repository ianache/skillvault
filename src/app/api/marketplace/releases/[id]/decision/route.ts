import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { client } from "@/lib/db";
import { decideRelease } from "@/lib/marketplace/releases";
import { actorFromSession, capabilityError, errorResponse, parseRequestId, requestBody } from "../../../../review-requests/route-utils";

type RouteContext = { params: Promise<{ id: string }> };

// POST: un reviewer aprueba o rechaza un release. El autor no puede aprobar el suyo.
export async function POST(request: NextRequest, context: RouteContext) {
  const session = await auth();
  const actor = session ? actorFromSession(session) : null;
  if (!actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const forbidden = capabilityError(actor, "review:manage");
  if (forbidden) return forbidden;
  const id = parseRequestId((await context.params).id);
  if (!id) return NextResponse.json({ error: "Invalid release id" }, { status: 422 });
  try {
    const body = (await requestBody(request)) as { decision?: unknown; comment?: unknown } | null;
    const comment = typeof body?.comment === "string" ? body.comment : null;
    const release = await decideRelease(id, { decision: body?.decision, comment }, actor, client);
    return NextResponse.json({ release });
  } catch (error) {
    return errorResponse(error);
  }
}
