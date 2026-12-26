import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { client } from "@/lib/db";
import { listReleases, proposeRelease, type ReleaseStatus } from "@/lib/marketplace/releases";
import { actorFromSession, capabilityError, errorResponse, requestBody } from "../../review-requests/route-utils";

const STATUSES: ReleaseStatus[] = ["pending", "approved", "rejected"];

// GET: cola de releases del canal público (reviewers).
export async function GET(request: NextRequest) {
  const session = await auth();
  const actor = session ? actorFromSession(session) : null;
  if (!actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const forbidden = capabilityError(actor, "review:manage");
  if (forbidden) return forbidden;
  const status = request.nextUrl.searchParams.get("status") as ReleaseStatus | null;
  if (status && !STATUSES.includes(status)) {
    return NextResponse.json({ error: "Invalid status" }, { status: 422 });
  }
  return NextResponse.json({ releases: await listReleases(client, status ?? undefined) });
}

// POST: un editor propone promover un tag vX.Y.Z (commit concreto) al canal público.
export async function POST(request: NextRequest) {
  const session = await auth();
  const actor = session ? actorFromSession(session) : null;
  if (!actor) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const forbidden = capabilityError(actor, "publish:create");
  if (forbidden) return forbidden;
  try {
    const body = (await requestBody(request)) as { tag?: unknown; commitSha?: unknown } | null;
    const release = await proposeRelease(
      { tag: body?.tag, commitSha: body?.commitSha },
      actor,
      client,
    );
    return NextResponse.json({ release }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
