import { NextResponse } from "next/server";
import { client } from "@/lib/db";
import { currentPublicRelease } from "@/lib/marketplace/releases";

// Público y sin autenticación: solo expone el último release APROBADO del canal `public`.
// Nunca devuelve propuestas pendientes ni rechazadas, ni nombres de quien aprobó.
// El mirror público consulta este endpoint y sirve el commit indicado.
export async function GET() {
  const release = await currentPublicRelease(client);
  return NextResponse.json(
    {
      release: release
        ? { tag: release.tag, commitSha: release.commitSha, approvedAt: release.decidedAt }
        : null,
    },
    { headers: { "Cache-Control": "public, max-age=60" } },
  );
}
