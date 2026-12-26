import { hasCapability } from "@/lib/auth/access-policy";
import type { ReviewActor, ReviewDatabaseClient } from "@/lib/review/types";

// Promoción de releases del marketplace público (C04).
// Reglas: el tag es vX.Y.Z y debe ser estrictamente mayor que el último aprobado;
// el autor de la propuesta no puede aprobarla (4 ojos); solo una decisión sobre una
// propuesta pendiente. El canal `preview` no pasa por aquí: sigue la rama en vivo.

export const RELEASE_CHANNEL = "public";

export type ReleaseStatus = "pending" | "approved" | "rejected";
export type ReleaseDecision = "approve" | "reject";

export type MarketplaceRelease = {
  id: number;
  channel: string;
  tag: string;
  commitSha: string;
  status: ReleaseStatus;
  proposedById: string;
  proposedByHandle: string | null;
  decidedById: string | null;
  decidedByHandle: string | null;
  decisionComment: string | null;
  createdAt: number;
  decidedAt: number | null;
};

const TAG_PATTERN = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const SHA_PATTERN = /^[0-9a-f]{40}$/;

export function parseReleaseTag(value: unknown): string {
  if (typeof value !== "string" || !TAG_PATTERN.test(value)) {
    throw new Error("Invalid release tag: expected vX.Y.Z");
  }
  return value;
}

export function parseCommitSha(value: unknown): string {
  if (typeof value !== "string" || !SHA_PATTERN.test(value)) {
    throw new Error("Invalid commit sha: expected 40 lowercase hex characters");
  }
  return value;
}

export function compareReleaseTags(a: string, b: string): number {
  const pa = a.slice(1).split(".").map(Number);
  const pb = b.slice(1).split(".").map(Number);
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

function toRelease(row: Record<string, unknown>): MarketplaceRelease {
  const text = (value: unknown) => (value === null || value === undefined ? null : String(value));
  const num = (value: unknown) => (value === null || value === undefined ? null : Number(value));
  return {
    id: Number(row.id),
    channel: String(row.channel),
    tag: String(row.tag),
    commitSha: String(row.commit_sha),
    status: String(row.status) as ReleaseStatus,
    proposedById: String(row.proposed_by_id),
    proposedByHandle: text(row.proposed_by_handle),
    decidedById: text(row.decided_by_id),
    decidedByHandle: text(row.decided_by_handle),
    decisionComment: text(row.decision_comment),
    createdAt: Number(row.created_at),
    decidedAt: num(row.decided_at),
  };
}

export async function getRelease(id: number, client: ReviewDatabaseClient): Promise<MarketplaceRelease> {
  const result = await client.execute({
    sql: "SELECT * FROM marketplace_releases WHERE id = ?",
    args: [id],
  });
  const row = result.rows[0];
  if (!row) throw new Error("Release not found");
  return toRelease(row);
}

// El release público vigente es el último aprobado. Como la aprobación exige tags
// crecientes, es también el de tag más alto.
export async function currentPublicRelease(client: ReviewDatabaseClient): Promise<MarketplaceRelease | null> {
  const result = await client.execute({
    sql: `SELECT * FROM marketplace_releases
      WHERE channel = ? AND status = 'approved'
      ORDER BY decided_at DESC, id DESC LIMIT 1`,
    args: [RELEASE_CHANNEL],
  });
  const row = result.rows[0];
  return row ? toRelease(row) : null;
}

export async function listReleases(
  client: ReviewDatabaseClient,
  status?: ReleaseStatus,
): Promise<MarketplaceRelease[]> {
  const result = status
    ? await client.execute({
        sql: "SELECT * FROM marketplace_releases WHERE channel = ? AND status = ? ORDER BY id DESC LIMIT 100",
        args: [RELEASE_CHANNEL, status],
      })
    : await client.execute({
        sql: "SELECT * FROM marketplace_releases WHERE channel = ? ORDER BY id DESC LIMIT 100",
        args: [RELEASE_CHANNEL],
      });
  return result.rows.map(toRelease);
}

export async function proposeRelease(
  input: { tag: unknown; commitSha: unknown },
  actor: ReviewActor,
  client: ReviewDatabaseClient,
): Promise<MarketplaceRelease> {
  if (!hasCapability(actor.roles, "publish:create")) throw new Error("Not allowed: publisher role is required");
  const tag = parseReleaseTag(input.tag);
  const commitSha = parseCommitSha(input.commitSha);

  const current = await currentPublicRelease(client);
  if (current && compareReleaseTags(tag, current.tag) <= 0) {
    throw new Error(`Release tag must be greater than the approved ${current.tag}`);
  }

  const open = await client.execute({
    sql: "SELECT id FROM marketplace_releases WHERE channel = ? AND tag = ? AND status = 'pending'",
    args: [RELEASE_CHANNEL, tag],
  });
  if (open.rows.length > 0) throw new Error("A pending release already exists for this tag");

  await client.execute({
    sql: `INSERT INTO marketplace_releases
      (channel, tag, commit_sha, status, proposed_by_id, proposed_by_handle, created_at)
      VALUES (?, ?, ?, 'pending', ?, ?, ?)`,
    args: [RELEASE_CHANNEL, tag, commitSha, actor.id, actor.handle ?? null, nowSeconds()],
  });

  const created = await client.execute({
    sql: "SELECT * FROM marketplace_releases WHERE channel = ? AND tag = ? AND status = 'pending' ORDER BY id DESC LIMIT 1",
    args: [RELEASE_CHANNEL, tag],
  });
  const row = created.rows[0];
  if (!row) throw new Error("Release could not be stored");
  return toRelease(row);
}

export async function decideRelease(
  id: number,
  input: { decision: unknown; comment?: string | null },
  actor: ReviewActor,
  client: ReviewDatabaseClient,
): Promise<MarketplaceRelease> {
  if (!hasCapability(actor.roles, "review:manage")) throw new Error("Reviewer role is required");
  if (input.decision !== "approve" && input.decision !== "reject") {
    throw new Error("Invalid release decision");
  }
  const decision = input.decision as ReleaseDecision;
  const comment = input.comment?.trim() || null;

  const release = await getRelease(id, client);
  if (release.proposedById === actor.id) throw new Error("Author cannot approve own release");
  if (release.status !== "pending") throw new Error("Release is not active");
  if (decision === "reject" && !comment) throw new Error("A general comment required for this decision");

  const apply = async (db: ReviewDatabaseClient) => {
    if (decision === "approve") {
      const current = await currentPublicRelease(db);
      if (current && compareReleaseTags(release.tag, current.tag) <= 0) {
        throw new Error(`Release tag must be greater than the approved ${current.tag}`);
      }
    }
    const status: ReleaseStatus = decision === "approve" ? "approved" : "rejected";
    await db.execute({
      sql: `UPDATE marketplace_releases
        SET status = ?, decided_by_id = ?, decided_by_handle = ?, decision_comment = ?, decided_at = ?
        WHERE id = ? AND status = 'pending'`,
      args: [status, actor.id, actor.handle ?? null, comment, nowSeconds(), id],
    });
  };

  if (client.transaction) {
    await client.transaction((tx) => apply(tx));
  } else {
    await apply(client);
  }
  return getRelease(id, client);
}
